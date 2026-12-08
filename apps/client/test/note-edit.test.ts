import { it } from 'node:test';
import assert from 'node:assert/strict';
import { LocalNotes, TYPE_TASK, TYPE_TECHNICAL } from '@my-notes/shared/local-notes';
import { SyncClient } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';
import { recordFeed } from '../src/record-feed.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: editing a feed note preserves identity/metadata, replaces references and queues one update; technical notes remain immutable`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const task = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Other task',
        text: '',
        textFormat: 'plain',
      });
      const type = await service.saveType({
        name: 'Feed note',
        color: '#eaf3ff',
        icon: '📋',
        referenceable: false,
        hierarchical: false,
        searchSymbol: '#',
        fields: [{ id: 'field-channel', name: 'Канал', valueType: 'string', required: false }],
      });
      const original = await service.saveNote({
        typeId: type.id,
        text: 'Исходный [[task-demo]]',
        textFormat: 'markdown',
        timestamp: '2026-12-06T10:00:00+03:00',
        fieldValues: { 'field-channel': 'личное' },
      });
      const before = await service.snapshot();
      const source = `Изменённый [[${task.id}]] и код \`[[task-demo]]\``;
      const updated = await service.saveNote({ ...original, text: source }, original.id, original);
      const after = await service.snapshot();
      for (const key of [
        'id',
        'typeId',
        'authorId',
        'createdAt',
        'timestamp',
        'textFormat',
        'fieldValues',
      ] as const)
        assert.deepEqual(updated[key], original[key]);
      assert.equal(after.notes.length, before.notes.length);
      assert.equal(after.operations.length, before.operations.length + 1);
      const operation = after.operations.at(-1);
      assert(operation && 'text' in operation.record);
      assert.equal(operation.entityId, original.id);
      assert.equal(operation.record.text, source);
      assert.deepEqual(
        after.references.filter((ref) => ref.sourceId === original.id),
        [{ sourceId: original.id, targetId: task.id }],
      );
      assert(
        !recordFeed('task-demo', after.notes, after.types, after.references).some(
          (note) => note.id === original.id,
        ),
      );
      assert(
        recordFeed(task.id, after.notes, after.types, after.references).some(
          (note) => note.id === original.id,
        ),
      );
      await assert.rejects(
        service.saveNote({ ...original, text: 'Stale' }, original.id, original),
        /изменилась/,
      );
      assert.deepEqual(await service.snapshot(), after);
      const failing = new LocalNotes(service.store, () => before.operations[0].operationId);
      await assert.rejects(
        failing.saveNote({ ...updated, text: 'Do not save [[task-demo]]' }, updated.id, updated),
      );
      assert.deepEqual(await service.snapshot(), after);
      await service.saveNote({ ...task, title: 'Renamed task' }, task.id);
      const withHistory = await service.snapshot();
      const technical = withHistory.notes.find((note) => note.typeId === TYPE_TECHNICAL)!;
      assert(technical);
      await assert.rejects(
        service.saveNote({ ...technical, text: 'Forbidden edit' }, technical.id, technical),
        /недоступен/,
      );
      assert.deepEqual(await service.snapshot(), withHistory);
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), withHistory);
      await new SyncClient(service.store, fixture.server).run();
      const peer = await fixture.open(1);
      await new SyncClient(peer.store, fixture.server).run();
      const received = (await peer.snapshot()).notes.find((note) => note.id === original.id)!;
      assert.equal(received.text, source);
      for (const key of [
        'id',
        'typeId',
        'authorId',
        'createdAt',
        'timestamp',
        'textFormat',
        'fieldValues',
      ] as const)
        assert.deepEqual(received[key], original[key]);
    } finally {
      await fixture.close();
    }
  });
}
