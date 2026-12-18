import assert from 'node:assert/strict';
import { it } from 'node:test';
import { noteReferences, referenceSearch } from '@my-notes/shared/references';
import { TYPE_NOTE, TYPE_PAGE, TYPE_TASK } from '@my-notes/shared/local-notes';
import { recordFeed } from '../src/record-feed.ts';
import { recordRelations } from '../src/record-relations.ts';
import { syncFixture } from './sync-fixture.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: card relations separate description/history, deduplicate, follow current children and survive restart without changing the queue`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const save = (typeId: string, title: string, parentId?: string) =>
        service.saveNote({ typeId, title, text: '', textFormat: 'plain', parentId });
      const parent = await save(TYPE_TASK, 'Проект');
      const child = await save(TYPE_TASK, 'Дочерняя', parent.id);
      const grandchild = await save(TYPE_TASK, 'Внучатая', child.id);
      const closed = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Завершённая',
        parentId: parent.id,
        text: '',
        textFormat: 'plain',
        fieldValues: { 'field-closed': true },
      });
      const direct = await save('type-person', 'Яна');
      const indirect = await save('type-person', 'Анна');
      const contact = await save('type-contact', 'Телефон');
      const firm = await save('type-firm', 'Фирма');
      const tag = await save('type-tag', 'Тег');
      const codeOnly = await save('type-person', 'В примере');
      const escapedOnly = await save('type-person', 'Экранированная');
      const unrelated = await save('type-person', 'Посторонняя');
      const customType = await service.saveType({
        name: 'Документы',
        color: '#ffffff',
        icon: '📄',
        referenceable: true,
        hierarchical: false,
        searchSymbol: '%',
        fields: [],
      });
      const custom = await save(customType.id, 'Договор');
      const current = await service.saveNote(
        {
          ...parent,
          text: `[[${direct.id}]] [[${direct.id}]] [[${parent.id}]] [[missing]] \`[[${codeOnly.id}]]\` \\[[${escapedOnly.id}]]`,
          textFormat: 'markdown',
        },
        parent.id,
      );
      await service.createLinkedNote(
        grandchild.id,
        [direct, indirect, contact, firm, tag, custom].map((note) => `[[${note.id}]]`).join(' '),
      );
      await service.saveNote({
        typeId: TYPE_NOTE,
        text: `[[${unrelated.id}]]`,
        textFormat: 'plain',
      });
      const before = await service.snapshot();
      const select = (data: typeof before) =>
        recordRelations(
          data.notes.find((note) => note.id === current.id)!,
          recordFeed(current.id, data.notes, data.types, data.references),
          data.notes,
          data.types,
          data.references,
        );
      const relations = select(before);
      assert.deepEqual(
        relations.types.map(({ label }) => label),
        ['Страницы', 'Задачи', 'Проверки', 'Люди', 'Контакты', 'Фирмы', 'Теги', 'Документы'],
      );
      assert.deepEqual(
        relations.children.map((note) => note.id),
        [child.id, closed.id],
      );
      const people = relations.types.find(({ type }) => type.id === 'type-person')!;
      assert.deepEqual(
        people.direct.map((note) => note.id),
        [direct.id],
      );
      assert.deepEqual(
        people.indirect.map((note) => note.id),
        [indirect.id],
      );
      for (const note of [contact, firm, tag, custom]) {
        assert(
          relations.types
            .find(({ type }) => type.id === note.typeId)
            ?.indirect.some((item) => item.id === note.id),
        );
      }
      assert.equal(
        relations.types.find(({ type }) => type.id === customType.id)?.label,
        'Документы',
      );
      assert(
        !relations.types.some((group) =>
          [...group.direct, ...group.indirect].some((note) => note.id === current.id),
        ),
      );
      assert.deepEqual(await service.snapshot(), before);
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), before);
      assert.deepEqual(select(await service.snapshot()), relations);

      // Tombstones and unavailable types must be ignored even if a stale index remains.
      const unavailable = {
        ...before,
        notes: before.notes.map((note) =>
          [direct.id, child.id].includes(note.id) ? { ...note, deletedAt: note.updatedAt } : note,
        ),
        types: before.types.map((type) =>
          type.id === customType.id ? { ...type, deletedAt: type.updatedAt } : type,
        ),
      };
      assert.deepEqual(
        select(unavailable).children.map((note) => note.id),
        [closed.id],
      );
      assert.equal(
        select(unavailable).types.find(({ type }) => type.id === 'type-person')!.direct.length,
        0,
      );
      assert(!select(unavailable).types.some(({ type }) => type.id === customType.id));
      await service.saveNote({ ...child, parentId: null }, child.id);
      const moved = select(await service.snapshot());
      assert.equal(moved.types.find(({ type }) => type.id === 'type-person')!.indirect.length, 0);
      assert.deepEqual(
        moved.children.map((note) => note.id),
        [closed.id],
      );
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: tag cards include incoming description links, update after edits and retain data and queue on restart`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const tag = await service.saveNote({
        typeId: 'type-tag',
        title: 'Психолог',
        text: '',
        textFormat: 'plain',
      });
      const save = (typeId: string, title: string, text: string, textFormat = 'plain' as const) =>
        service.saveNote({ typeId, title, text, textFormat });
      const anna = await save('type-person', 'Анна', `[[${tag.id}]] [[${tag.id}]]`);
      const yana = await service.saveNote({
        typeId: 'type-person',
        title: 'Яна',
        text: `<p>[[${tag.id}]]</p>`,
        textFormat: 'html',
      });
      const reciprocal = await save('type-person', 'Взаимная', `[[${tag.id}]]`);
      const historyOnly = await save('type-person', 'Из заметки', '');
      const contact = await save('type-contact', 'Контакт', `[[${tag.id}]]`);
      const firm = await save('type-firm', 'Фирма', `[[${tag.id}]]`);
      const directPage = await save(TYPE_PAGE, 'Справочная страница', `[[${tag.id}]]`);
      const incomingPage = await save(TYPE_PAGE, 'Источники', `[[${tag.id}]]`);
      const indirectPage = await save(TYPE_PAGE, 'Перечень услуг', 'Текст страницы');
      const task = await save(TYPE_TASK, 'Задача', `[[${tag.id}]]`);
      const otherTag = await save('type-tag', 'Другой тег', `[[${tag.id}]]`);
      const customType = await service.saveType({
        name: 'Документы',
        color: '#ffffff',
        icon: '📄',
        referenceable: true,
        hierarchical: false,
        searchSymbol: '%',
        fields: [],
      });
      const custom = await save(customType.id, 'Документ', `[[${tag.id}]]`);
      await save('type-person', 'Посторонний', 'Психолог');
      await save('type-person', 'Экранированный', `\\[[${tag.id}]]`);
      await service.saveNote({
        typeId: 'type-person',
        title: 'Пример Markdown',
        text: `\`[[${tag.id}]]\``,
        textFormat: 'markdown',
      });
      await service.saveNote({
        typeId: 'type-person',
        title: 'Пример HTML',
        text: `<code>[[${tag.id}]]</code>`,
        textFormat: 'html',
      });
      const current = await service.saveNote(
        { ...tag, text: `[[${reciprocal.id}]] [[${tag.id}]] [[${directPage.id}]]` },
        tag.id,
      );
      await service.createLinkedNote(
        tag.id,
        [anna, reciprocal, historyOnly, directPage, indirectPage]
          .map((note) => `[[${note.id}]]`)
          .join(' '),
      );
      const before = await service.snapshot();
      const select = (data: typeof before) =>
        recordRelations(
          current,
          recordFeed(tag.id, data.notes, data.types, data.references),
          data.notes,
          data.types,
          data.references,
        );
      const relations = select(before);
      const pages = relations.types.find(({ type }) => type.id === TYPE_PAGE)!;
      assert.equal(pages.label, 'Страницы');
      assert.deepEqual(pages.direct, [directPage]);
      assert.deepEqual(pages.incoming, [incomingPage]);
      assert.deepEqual(pages.indirect, [indirectPage]);
      assert.deepEqual(
        referenceSearch('Открыть ~спРа', 'plain', 13, before.notes, before.types)?.candidates,
        [directPage],
      );
      const people = relations.types.find(({ type }) => type.id === 'type-person')!;
      assert.deepEqual(
        people.direct.map((note) => note.id),
        [reciprocal.id],
      );
      assert.deepEqual(
        people.incoming.map((note) => note.id),
        [anna.id, yana.id],
      );
      assert.deepEqual(
        people.indirect.map((note) => note.id),
        [historyOnly.id],
      );
      for (const note of [contact, firm, task, otherTag, custom]) {
        assert.deepEqual(
          relations.types.find(({ type }) => type.id === note.typeId)!.incoming.map((n) => n.id),
          [note.id],
        );
      }
      assert.deepEqual(await service.snapshot(), before);
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), before);
      assert.deepEqual(select(await service.snapshot()), relations);

      // Even a stale index must not expose deleted records or unavailable types.
      const stale = {
        ...before,
        notes: before.notes.map((note) =>
          note.id === yana.id ? { ...note, deletedAt: note.updatedAt } : note,
        ),
        types: before.types.map((type) =>
          type.id === customType.id ? { ...type, deletedAt: type.updatedAt } : type,
        ),
      };
      assert.deepEqual(
        select(stale)
          .types.find(({ type }) => type.id === 'type-person')!
          .incoming.map((n) => n.id),
        [anna.id],
      );
      assert(!select(stale).types.some(({ type }) => type.id === customType.id));

      await service.saveNote({ ...anna, text: '' }, anna.id);
      const updated = select(await service.snapshot()).types.find(
        ({ type }) => type.id === 'type-person',
      )!;
      assert.deepEqual(
        updated.incoming.map((note) => note.id),
        [yana.id],
      );
      assert.deepEqual(
        updated.indirect.map((note) => note.id),
        [anna.id, historyOnly.id],
      );
    } finally {
      await fixture.close();
    }
  });
}

it('flat cards have no children; related records sort within each group and ignore literal HTML links', async () => {
  const fixture = await syncFixture('IndexedDB');
  try {
    const service = await fixture.open(0);
    const person = await service.saveNote({
      typeId: 'type-person',
      title: 'Человек',
      text: '',
      textFormat: 'plain',
    });
    const tags = await Promise.all(
      ['Я', 'А', 'Код'].map((title) =>
        service.saveNote({ typeId: 'type-tag', title, text: '', textFormat: 'plain' }),
      ),
    );
    const saved = await service.saveNote(
      {
        ...person,
        text: `<p>[[${tags[0].id}]] [[${tags[1].id}]]</p><code>[[${tags[2].id}]]</code>`,
        textFormat: 'html',
      },
      person.id,
    );
    const data = await service.snapshot();
    const notes = [...data.notes, { ...person, id: 'invalid-child', parentId: person.id }];
    const result = recordRelations(saved, [], notes, data.types, notes.flatMap(noteReferences));
    assert.deepEqual(result.children, []);
    assert.deepEqual(
      result.types.find(({ type }) => type.id === 'type-tag')!.direct.map((note) => note.title),
      ['А', 'Я'],
    );
  } finally {
    await fixture.close();
  }
});
