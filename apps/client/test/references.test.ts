import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReferences, referenceSearch, referenceTarget } from '@my-notes/shared/references';
import { LocalNotes, TYPE_TASK, TYPE_USER } from '@my-notes/shared/local-notes';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';

const ids = (text: string, format: 'plain' | 'markdown' | 'html') =>
  parseReferences(text, format).flatMap((p) => (p.kind === 'reference' ? [p.targetId] : []));

test('references preserve source IDs, escapes and literal text in every format', () => {
  for (const format of ['plain', 'markdown', 'html'] as const) {
    assert.deepEqual(ids('До [[task-1]] и [[user-1]], [[missing]].', format), [
      'task-1',
      'user-1',
      'missing',
    ]);
    const parts = parseReferences(String.raw`\[[literal]] и [[real]]`, format);
    assert.equal(parts[0].kind, 'text');
    assert.equal(parts[0].kind === 'text' && parts[0].text, '[[literal]]');
    assert.deepEqual(ids(String.raw`\[[literal]] \\[[real]] \\\[[literal-2]]`, format), ['real']);
    assert.deepEqual(ids('Обычный [текст], [[ ]] [[]] [[не завершено', format), []);
  }
  assert.deepEqual(ids('`[[plain-code]]` <code>[[plain-html]]</code>', 'plain'), [
    'plain-code',
    'plain-html',
  ]);
});

test('Markdown code spans, fenced/indented code and nested containers stay literal', () => {
  const source =
    '[[yes]] `[[inline]]` ``x ` [[two]]``\n```ts\n[[fenced]]\n```\n~~~\n[[tilde]]\n~~~\n    [[indented]]\n\n> ```\n> [[quoted]]\n> ```\n\n- ```\n  [[list-code]]\n  ```\n\n[[after]]';
  assert.deepEqual(ids(source, 'markdown'), ['yes', 'after']);
  assert.deepEqual(ids('```\n[[unclosed]]', 'markdown'), []);
  assert.deepEqual(ids('`unmatched [[yes]]', 'markdown'), ['yes']);
  assert.deepEqual(ids('``a ` [[literal]] `` [[yes]]', 'markdown'), ['yes']);
  assert.deepEqual(ids('```html\n<pre>\n```\n[[after-example]]', 'markdown'), ['after-example']);
  assert.deepEqual(ids('[label](https://example.test/[[url]]) [[yes]]', 'markdown'), ['yes']);
  assert.deepEqual(ids('[[yes]]\n\n[yes]: https://example.test/', 'markdown'), ['yes']);
  assert.deepEqual(
    ids('![[alt]](image.png) ![[alt]][image]\n\n[image]: image.png', 'markdown'),
    [],
  );
});

test('HTML only recognizes text, excluding code/pre, attributes, comments and raw elements', () => {
  const source =
    '<p title="[[attribute]] >">[[yes]]</p><!-- [[comment]] --><CODE class="x">[[code]]</CODE><pre><b>[[nested]]</b></pre><script>[[script]]</script><style>[[style]]</style><textarea>[[textarea]]</textarea>&#91;&#91;encoded&#93;&#93; [[after]]';
  for (const format of ['html', 'markdown'] as const) {
    assert.deepEqual(ids(source, format), ['yes', 'after']);
  }
  assert.deepEqual(ids('<pre>[[unclosed]]', 'html'), []);
});

test('search chooses the nearest trigger regardless of type order or symbol length', async () => {
  const store = new IndexedDbStore(`reference-triggers-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const data = await service.snapshot();
    const user = { ...data.notes.find((n) => n.typeId === TYPE_USER)!, title: 'Иван' };
    const task = { ...data.notes.find((n) => n.typeId === TYPE_TASK)!, title: 'Проверить' };
    const notes = [user, task];
    for (const types of [data.types, data.types.slice().reverse()]) {
      for (const format of ['plain', 'markdown', 'html'] as const) {
        for (const [prefix, target] of [
          ['@ив &пр', task],
          ['&пр @ив', user],
        ] as const) {
          const search = referenceSearch(`${prefix} хвост`, format, prefix.length, notes, types);
          assert.deepEqual(search, {
            start: 4,
            end: prefix.length,
            query: prefix.slice(5),
            types: types.filter((t) => t.searchSymbol === prefix[4]),
            candidates: [target],
          });
        }
      }
      const longerEarlier = types.map((t) =>
        t.id === TYPE_USER ? { ...t, searchSymbol: '@@' } : t,
      );
      assert.deepEqual(referenceSearch('@@ив &пр', 'plain', 8, notes, longerEarlier), {
        start: 5,
        end: 8,
        query: 'пр',
        types: longerEarlier.filter((t) => t.id === TYPE_TASK),
        candidates: [task],
      });
      const overlapping = types.map((t) => ({
        ...t,
        searchSymbol: t.id === TYPE_TASK ? '#п' : '#',
      }));
      assert.deepEqual(referenceSearch('#провер', 'plain', 7, notes, overlapping), {
        start: 0,
        end: 7,
        query: 'ровер',
        types: overlapping.filter((t) => t.id === TYPE_TASK),
        candidates: [task],
      });
    }
  } finally {
    await store.close();
    await store.db.delete();
  }
});

test('search combines referenceable types sharing a symbol, resolves current titles and guards literal contexts', async () => {
  const store = new IndexedDbStore(`reference-search-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    for (const id of [TYPE_USER, TYPE_TASK]) {
      const type = (await service.snapshot()).types.find((t) => t.id === id)!;
      await service.saveType({ ...type, searchSymbol: '#' }, id);
    }
    const user = (await service.snapshot()).notes.find((n) => n.typeId === TYPE_USER)!;
    await service.saveNote({ ...user, title: 'Проверяющий' }, user.id);
    const data = await service.snapshot();
    for (const query of ['#', '#п', '#1', '# п']) {
      assert.equal(
        referenceSearch(query, 'plain', query.length, data.notes, data.types),
        undefined,
      );
    }
    const search = referenceSearch('#пр', 'plain', 3, data.notes, data.types)!;
    assert.deepEqual(
      new Set(search.candidates.map((n) => n.typeId)),
      new Set([TYPE_TASK, TYPE_USER]),
    );
    assert.equal(
      referenceSearch('#локаль', 'plain', 7, data.notes, data.types)?.candidates[0]?.id,
      'task-demo',
    );
    for (const [text, format, cursor] of [
      ['mail#пр', 'plain', 7],
      [String.raw`\#пр`, 'plain', 4],
      ['`#пр`', 'markdown', 4],
      ['<code>#пр</code>', 'html', 9],
      ['<p title="#пр">', 'html', 12],
    ] as const) {
      assert.equal(referenceSearch(text, format, cursor, data.notes, data.types), undefined);
    }
    const targets = Array.from({ length: 10 }, (_, i) => ({
      ...user,
      id: `candidate-${i}`,
      title: `Проверяющий ${i}`,
    }));
    assert.equal(referenceSearch('#пр', 'plain', 3, targets, data.types)?.candidates.length, 5);
    assert.equal(
      referenceSearch('#пр', 'plain', 3, targets.slice().reverse(), data.types)?.candidates[0].id,
      'candidate-0',
    );
    const unavailableTypes = data.types.map((type, index) => ({
      ...type,
      id: `unavailable-${index}`,
      ...(index % 2 ? { deletedAt: type.updatedAt } : { referenceable: false }),
    }));
    const empty = referenceSearch(
      '#Новое имя хвост',
      'plain',
      10,
      [],
      [...data.types, ...unavailableTypes],
    )!;
    assert.equal(empty.query, 'Новое имя');
    assert.deepEqual(empty.candidates, []);
    assert.deepEqual(
      empty.types,
      data.types.filter((type) => type.referenceable && type.searchSymbol === '#'),
    );
    assert.equal(referenceTarget('note-demo', data.notes, data.types), undefined);
    assert.equal(referenceTarget('missing', data.notes, data.types), undefined);
    const task = data.notes.find((n) => n.id === 'task-demo')!;
    const missingNote = await service.saveNote({
      typeId: 'type-note',
      text: '[[missing]]',
      textFormat: 'plain',
    });
    const beforeArrival = await service.snapshot();
    // Simulate a received record; synchronization itself belongs to step 4.
    await store.transaction((tx) =>
      tx.putNote({ ...task, id: 'missing', title: 'Загруженная цель' }),
    );
    const arrived = await service.snapshot();
    assert.equal(
      referenceTarget('missing', arrived.notes, arrived.types)?.title,
      'Загруженная цель',
    );
    assert.deepEqual(arrived.operations, beforeArrival.operations);
    assert.equal(arrived.notes.find((n) => n.id === missingNote.id)!.text, '[[missing]]');
    assert.deepEqual(arrived.references, beforeArrival.references);
    await service.saveNote({ ...task, title: 'Новое имя' }, task.id);
    const after = await service.snapshot();
    assert.equal(referenceTarget(task.id, after.notes, after.types)?.title, 'Новое имя');
    assert.equal(
      after.notes.find((n) => n.id === 'note-demo')!.text,
      'Тестовая заметка к [[task-demo]].',
    );
    assert.equal(
      referenceTarget(task.id, [{ ...task, deletedAt: task.updatedAt }], after.types),
      undefined,
    );
  } finally {
    await store.close();
    await store.db.delete();
  }
});

test('search finds contacts by numeric and mixed titles, including phone numbers with a plus', async () => {
  const store = new IndexedDbStore(`reference-numbers-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const { types } = await service.snapshot();
    const phone = await service.saveNote({
      typeId: 'type-contact',
      title: '+79991234567',
      text: '',
      textFormat: 'plain',
    });
    const mixed = await service.saveNote({
      typeId: 'type-contact',
      title: '7я линия',
      text: '',
      textFormat: 'plain',
    });
    const numbered = await service.saveNote({
      typeId: 'type-contact',
      title: 'я7@example.test',
      text: '',
      textFormat: 'plain',
    });
    const notes = [phone, mixed, numbered];
    for (const format of ['plain', 'markdown', 'html'] as const) {
      for (const [query, target] of [
        ['79', phone],
        ['+79', phone],
        ['999123', phone],
        [' +79991234567 ', phone],
        ['7я', mixed],
        ['я7', numbered],
      ] as const) {
        const prefix = `До @${query}`;
        const search = referenceSearch(`${prefix} хвост`, format, prefix.length, notes, types);
        assert.ok(search);
        assert.equal(search.query, query.trim());
        assert.equal(search.start, 3);
        assert.equal(search.end, prefix.length);
        assert.deepEqual(search.candidates, [target]);
      }
      for (const query of ['@', '@7', '@+', '@ 7 ', '@79\n', '@79[']) {
        assert.equal(referenceSearch(query, format, query.length, notes, types), undefined);
      }
    }
    for (const [text, format, cursor] of [
      ['mail@79', 'plain', 7],
      [String.raw`\@79`, 'plain', 4],
      ['`@79`', 'markdown', 4],
      ['<code>@79</code>', 'html', 9],
      ['<p title="@79">', 'html', 12],
    ] as const) {
      assert.equal(referenceSearch(text, format, cursor, notes, types), undefined);
    }
  } finally {
    await store.close();
    await store.db.delete();
  }
});

test('search keeps punctuation significant from the first two non-whitespace characters', async () => {
  const store = new IndexedDbStore(`reference-punctuation-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const { notes, types } = await service.snapshot();
    const template = notes.find((note) => note.typeId === TYPE_USER)!;
    const targets = ['Т-Банк', 'C++', '.NET', '«Банк»', '1-С', '+79991234567', '😀Банк'].map(
      (title, index) => ({ ...template, id: `punctuation-${index}`, title }),
    );
    const banks = Array.from({ length: 10 }, (_, index) => ({
      ...template,
      id: `bank-${index}`,
      title: `Банк ${index}`,
    }));
    const candidates = [...banks, ...targets];
    for (const format of ['plain', 'markdown', 'html'] as const) {
      for (const [query, index] of [
        ['Т-', 0],
        ['т-банк', 0],
        [' C+ ', 1],
        ['C++', 1],
        ['.N', 2],
        ['«Б', 3],
        ['1-', 4],
        ['+7', 5],
        ['😀Б', 6],
      ] as const) {
        const prefix = `До @${query}`;
        const search = referenceSearch(`${prefix} хвост`, format, prefix.length, candidates, types);
        assert.ok(search, `${format}: ${query}`);
        assert.equal(search.query, query.trim());
        assert.equal(search.start, 3);
        assert.equal(search.end, prefix.length);
        assert.deepEqual(search.candidates, [targets[index]]);
      }
      for (const query of ['ТБ', 'Т -', 'C--', 'Т Банк']) {
        const source = `@${query}`;
        assert.deepEqual(
          referenceSearch(source, format, source.length, candidates, types)?.candidates,
          [],
        );
      }
      for (const query of [
        'Т',
        '-',
        '.',
        '😀',
        ' Т ',
        'Т \t',
        'Т-\n',
        'Т-[',
        'Т-]',
        'Т-<',
        'Т->',
      ]) {
        const source = `@${query}`;
        assert.equal(referenceSearch(source, format, source.length, candidates, types), undefined);
      }
    }
  } finally {
    await store.close();
    await store.db.delete();
  }
});

test('search trims query edges while preserving replacement offsets, inner spaces and literal guards', async () => {
  const store = new IndexedDbStore(`reference-whitespace-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const { notes, types } = await service.snapshot();
    const user = { ...notes.find((note) => note.typeId === TYPE_USER)!, title: 'Иван Петров' };
    for (const format of ['plain', 'markdown', 'html'] as const) {
      for (const raw of ['ив', ' ив', 'ив ', '  ив  ', '\tИван Пе\u00a0']) {
        const prefix = `До @${raw}`;
        const search = referenceSearch(`${prefix} хвост`, format, prefix.length, [user], types);
        assert.ok(search);
        assert.equal(search.query, raw.trim());
        assert.equal(search.start, 3);
        assert.equal(search.end, prefix.length);
        assert.deepEqual(search.candidates, [user]);
      }
      for (const raw of [' ', ' и ', '\nив', 'ив\r', 'ив\n', 'ив[']) {
        const source = `@${raw}`;
        assert.equal(referenceSearch(source, format, source.length, [user], types), undefined);
      }
    }
    const source = '@Иван  Петров ';
    assert.deepEqual(
      referenceSearch(source, 'plain', source.length, [user], types)?.candidates,
      [],
    );
  } finally {
    await store.close();
    await store.db.delete();
  }
});
