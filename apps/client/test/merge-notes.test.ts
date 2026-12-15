import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalNotes,
  TYPE_NOTE,
  TYPE_TASK,
  TYPE_TECHNICAL,
  TYPE_USER,
  DEMO_USER,
} from '@my-notes/shared/local-notes';
import { SyncClient } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: merge redirects parsed links and children atomically, survives restart and sync`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const source = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Дубликат',
        text: 'Исходное описание',
        textFormat: 'plain',
      });
      const target = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Оригинал',
        text: 'Описание оригинала',
        textFormat: 'plain',
      });
      const child = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Дочерняя',
        parentId: source.id,
        text: '',
        textFormat: 'plain',
      });
      const link = `[[${source.id}]]`;
      const replacement = `[[${target.id}]]`;
      const inputs = [
        {
          textFormat: 'plain' as const,
          text: `${link} ${link} \\${link}`,
          expected: `${replacement} ${replacement} \\${link}`,
        },
        {
          textFormat: 'markdown' as const,
          text: `${link} \`${link}\` [сайт](https://example.com/${link})`,
          expected: `${replacement} \`${link}\` [сайт](https://example.com/${link})`,
        },
        {
          textFormat: 'html' as const,
          text: `<b>${link}</b><code>${link}</code><a href="${link}">пример</a>`,
          expected: `<b>${replacement}</b><code>${link}</code><a href="${link}">пример</a>`,
        },
      ];
      const linked = [];
      for (const input of inputs)
        linked.push(
          await service.saveNote({
            typeId: TYPE_NOTE,
            text: input.text,
            textFormat: input.textFormat,
          }),
        );
      await new SyncClient(service.store, fixture.server).run();
      const before = await service.snapshot();
      const currentSource = before.notes.find((note) => note.id === source.id)!;
      const currentTarget = before.notes.find((note) => note.id === target.id)!;
      const history = before.notes.filter(
        (note) => note.typeId === TYPE_TECHNICAL && note.text.includes(link),
      );
      assert(history.length);
      // Fail after one dependent and its queue entry have been written.
      let calls = 0;
      const failing = new LocalNotes(service.store, () =>
        ++calls <= 2 ? 'duplicate-operation' : crypto.randomUUID(),
      );
      await assert.rejects(failing.mergeNotes(source.id, target.id));
      assert.deepEqual(await service.snapshot(), before);
      await service.mergeNotes(source.id, target.id, currentSource, currentTarget);
      const after = await service.snapshot();
      assert(!after.notes.some((note) => note.id === source.id));
      assert.equal(after.notes.find((note) => note.id === child.id)?.parentId, target.id);
      assert.deepEqual(
        after.notes.find((note) => note.id === target.id),
        currentTarget,
      );
      for (const [index, note] of linked.entries())
        assert.equal(after.notes.find((item) => item.id === note.id)?.text, inputs[index].expected);
      for (const note of history) {
        const updated = after.notes.find((item) => item.id === note.id)!;
        assert(updated && updated.text.includes(replacement) && !updated.text.includes(link));
      }
      assert(!after.references.some((reference) => reference.targetId === source.id));
      assert.equal(after.operations.at(-1)?.entityId, source.id);
      assert(after.operations.at(-1)?.record.deletedAt);
      assert.deepEqual(
        after.operations.map((op) => op.sequence),
        after.operations.map((op) => op.sequence).sort((a, b) => a - b),
      );
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), after);
      await new SyncClient(service.store, fixture.server).run();
      const peer = await fixture.open(1);
      await new SyncClient(peer.store, fixture.server).run();
      const received = await peer.snapshot();
      assert(!received.notes.some((note) => note.id === source.id));
      assert.equal(received.notes.find((note) => note.id === child.id)?.parentId, target.id);
      for (const [index, note] of linked.entries())
        assert.equal(
          received.notes.find((item) => item.id === note.id)?.text,
          inputs[index].expected,
        );
      assert.equal((await service.snapshot()).operations.length, 0);
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: merge rejects stale choices, cycles, protected/deleted records and different types without writes`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      const source = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Source',
        text: '',
        textFormat: 'plain',
      });
      const target = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Target',
        text: '',
        textFormat: 'plain',
      });
      const child = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Child',
        text: '',
        textFormat: 'plain',
        parentId: source.id,
      });
      const descendant = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Descendant',
        text: '',
        textFormat: 'plain',
        parentId: child.id,
      });
      const user = await service.saveNote({
        typeId: TYPE_USER,
        title: 'User',
        text: '',
        textFormat: 'plain',
      });
      const ordinary = await service.saveNote({
        typeId: TYPE_NOTE,
        text: 'Обычная',
        textFormat: 'plain',
      });
      await service.saveNote({ ...source, text: 'Изменено' }, source.id);
      const before = await service.snapshot();
      const technical = before.notes.find((note) => note.typeId === TYPE_TECHNICAL)!;
      for (const args of [
        [source.id, source.id],
        [source.id, child.id],
        [source.id, descendant.id],
        [source.id, user.id],
        [DEMO_USER, user.id],
        [ordinary.id, target.id],
        [technical.id, target.id],
        ['missing', target.id],
        [source.id, 'missing'],
      ]) {
        await assert.rejects(service.mergeNotes(args[0], args[1]));
        assert.deepEqual(await service.snapshot(), before);
      }
      await assert.rejects(service.mergeNotes(source.id, target.id, source, target), /изменилась/);
      await service.saveNote({ ...target, text: 'Цель изменена' }, target.id);
      const changed = await service.snapshot();
      await assert.rejects(
        service.mergeNotes(source.id, target.id, undefined, target),
        /изменилась/,
      );
      assert.deepEqual(await service.snapshot(), changed);
      await service.deleteNote(target.id);
      const deleted = await service.snapshot();
      await assert.rejects(service.mergeNotes(source.id, target.id), /удалена/);
      await assert.rejects(service.mergeNotes(target.id, source.id), /удалена/);
      assert.deepEqual(await service.snapshot(), deleted);
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: merging users redirects authorship and self-references on the retained record`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      const source = await service.saveNote({
        typeId: TYPE_USER,
        title: 'Duplicate user',
        text: '',
        textFormat: 'plain',
      });
      const target = await service.saveNote({
        typeId: TYPE_USER,
        title: 'Retained user',
        text: `[[${source.id}]]`,
        textFormat: 'plain',
      });
      const note = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `Автор [[${source.id}]]`,
        textFormat: 'plain',
      });
      await service.store.transaction(async (tx) => {
        await tx.putNote({ ...note, authorId: source.id, revisionId: 'author-base' });
        await tx.putNote({ ...target, authorId: source.id });
      });
      const saved = await service.mergeNotes(source.id, target.id);
      const after = await service.snapshot();
      const rewritten = after.notes.find((item) => item.id === note.id)!;
      assert.equal(rewritten.authorId, target.id);
      assert.equal(rewritten.revisionId, 'author-base');
      assert.equal(saved.authorId, target.id);
      assert.equal(saved.text, `[[${target.id}]]`);
      assert(
        after.operations.some(
          (op) => op.entityId === note.id && op.baseRevisionId === 'author-base',
        ),
      );
    } finally {
      await fixture.close();
    }
  });
}
