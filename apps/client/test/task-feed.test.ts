import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalNotes,
  TYPE_NOTE,
  TYPE_TASK,
  TYPE_USER,
  TYPE_TECHNICAL,
} from '@my-notes/shared/local-notes';
import type { NoteInput } from '@my-notes/shared/local-notes';
import { SyncClient } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';
import { recordFeed } from '../src/record-feed.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: task feed follows the current subtree, deduplicates references and excludes referenceable/deleted records and code`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      const parent = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Project',
        text: '',
        textFormat: 'plain',
      });
      const child = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Child',
        parentId: parent.id,
        text: '',
        textFormat: 'plain',
      });
      const both = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `Both [[${parent.id}]] [[${child.id}]] [[${child.id}]]`,
        textFormat: 'plain',
        timestamp: '2026-12-06T13:00:00+03:00',
      });
      const early = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `Child [[${child.id}]]`,
        textFormat: 'plain',
        timestamp: '2026-12-06T09:00:00Z',
      });
      const code = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `\`[[${parent.id}]]\``,
        textFormat: 'markdown',
      });
      const escaped = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `\\[[${parent.id}]]`,
        textFormat: 'plain',
      });
      const user = await service.saveNote({
        typeId: TYPE_USER,
        title: 'Person',
        text: `[[${parent.id}]]`,
        textFormat: 'plain',
      });
      const type = await service.saveType({
        name: 'Coloured note',
        color: '#fef1cf',
        icon: '📌',
        referenceable: false,
        hierarchical: false,
        searchSymbol: '#',
        fields: [],
      });
      const coloured = await service.saveNote({
        typeId: type.id,
        text: `[[${parent.id}]]`,
        textFormat: 'plain',
      });
      let data = await service.snapshot();
      const feed = recordFeed(parent.id, data.notes, data.types, data.references);
      assert.deepEqual(
        feed.slice(0, 2).map((n) => n.id),
        [early.id, both.id],
      );
      assert.equal(feed.filter((n) => n.id === both.id).length, 1);
      assert(feed.some((n) => n.id === coloured.id));
      assert(feed.some((n) => n.typeId === TYPE_TECHNICAL));
      for (const id of [parent.id, child.id, user.id, code.id, escaped.id])
        assert(!feed.some((n) => n.id === id));
      assert(
        !recordFeed(
          parent.id,
          data.notes,
          data.types.map((t) => (t.id === type.id ? { ...t, deletedAt: t.updatedAt } : t)),
          data.references,
        ).some((n) => n.id === coloured.id),
      );
      assert(
        !recordFeed(
          parent.id,
          data.notes.map((n) => (n.id === both.id ? { ...n, deletedAt: n.updatedAt } : n)),
          data.types,
          data.references,
        ).some((n) => n.id === both.id),
      );
      const other = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Other project',
        text: '',
        textFormat: 'plain',
      });
      await service.saveNote({ ...child, parentId: other.id }, child.id);
      data = await service.snapshot();
      assert(
        !recordFeed(parent.id, data.notes, data.types, data.references).some(
          (n) => n.id === early.id,
        ),
      );
      assert(
        recordFeed(parent.id, data.notes, data.types, data.references).some(
          (n) => n.id === both.id,
        ),
      );
      assert(
        recordFeed(other.id, data.notes, data.types, data.references).some(
          (n) => n.id === early.id,
        ),
      );
      // A corrupt cycle must not prevent opening the feed.
      const cycle = data.notes.map((n) =>
        n.id === parent.id
          ? { ...n, parentId: child.id }
          : n.id === child.id
            ? { ...n, parentId: parent.id }
            : n,
      );
      assert(
        recordFeed(parent.id, cycle, data.types, data.references).some((n) => n.id === early.id),
      );
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: composer appends one real task reference, preserves manual links, queues atomically and survives restart/sync`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const task = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Conversation',
        text: 'Keep original text',
        textFormat: 'plain',
        fieldValues: { 'field-closed': false, 'field-start-date': '2026-12-01' },
      });
      const before = await service.snapshot();
      const added = await service.createLinkedNote(task.id, 'Новая заметка\nВторая строка  ');
      assert.equal(added.text, `Новая заметка\nВторая строка\n[[${task.id}]]`);
      const manual = `Уже есть [[${task.id}]] в середине текста`;
      assert.equal((await service.createLinkedNote(task.id, manual)).text, manual);
      const escaped = `Это текст \\[[${task.id}]]`;
      assert.equal(
        (await service.createLinkedNote(task.id, escaped)).text,
        `${escaped}\n[[${task.id}]]`,
      );
      const saved = await service.snapshot();
      assert.equal(saved.operations.length, before.operations.length + 3);
      assert(saved.references.some((r) => r.sourceId === added.id && r.targetId === task.id));
      const failing = new LocalNotes(service.store, () => before.operations[0].operationId);
      await assert.rejects(failing.createLinkedNote(task.id, 'Не сохранять'));
      assert.deepEqual(await service.snapshot(), saved);
      await assert.rejects(service.createLinkedNote(task.id, '  \n  '), /Введите текст/);
      await assert.rejects(service.createLinkedNote('missing', 'Текст'), /недоступна/);
      await assert.rejects(service.createLinkedNote('note-demo', 'Текст'), /недоступна/);
      const edit: NoteInput = {
        ...task,
        title: 'Edited',
        fieldValues: { ...task.fieldValues, 'field-due-date': '2026-12-07' },
      };
      await service.saveNote(edit, task.id, task);
      const afterEdit = await service.snapshot();
      await assert.rejects(
        service.saveNote({ ...edit, title: 'Stale' }, task.id, task),
        /изменилась/,
      );
      assert.deepEqual(await service.snapshot(), afterEdit);
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), afterEdit);
      const restored = await service.snapshot();
      assert(
        recordFeed(task.id, restored.notes, restored.types, restored.references).some(
          (n) => n.id === added.id,
        ),
      );
      const restoredTask = restored.notes.find((n) => n.id === task.id)!;
      assert.equal(restoredTask.text, 'Keep original text');
      assert.equal(restoredTask.fieldValues['field-start-date'], '2026-12-01');
      await new SyncClient(service.store, fixture.server).run();
      const peer = await fixture.open(1);
      await new SyncClient(peer.store, fixture.server).run();
      const received = await peer.snapshot();
      assert.equal(received.notes.find((n) => n.id === added.id)?.text, added.text);
      assert(
        recordFeed(task.id, received.notes, received.types, received.references).some(
          (n) => n.id === added.id,
        ),
      );
    } finally {
      await fixture.close();
    }
  });
}
