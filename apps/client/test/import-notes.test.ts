import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_USER,
  TYPE_NOTE,
  TYPE_TASK,
  TYPE_TECHNICAL,
  TYPE_USER,
} from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { notesToCsv } from '@my-notes/shared/csv';
import { SyncClient, type SyncTransport } from '@my-notes/shared/sync';
import { ServerModel, syncFixture } from './sync-fixture.ts';

function csvNote(id: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    typeId: TYPE_NOTE,
    authorId: DEMO_USER,
    timestamp: '2036-12-05T10:00:00.000Z',
    text: '',
    textFormat: 'plain',
    fieldValues: {},
    createdAt: '2036-12-05T10:00:00.000Z',
    updatedAt: '2036-12-05T10:00:00.000Z',
    updatedById: DEMO_USER,
    deviceId: 'device-export',
    revisionId: 'server-rev-from-file',
    deletedAt: null,
    ...extra,
  };
}

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: rejects CSV changes to immutable fields atomically before and after sync`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const otherAuthor = await service.saveNote({
        typeId: TYPE_USER,
        title: 'Другой автор',
        text: '',
        textFormat: 'plain',
      });
      const note = await service.saveNote({
        typeId: TYPE_NOTE,
        text: 'Исходная',
        textFormat: 'plain',
      });
      for (const synced of [false, true]) {
        if (synced) await new SyncClient(service.store, fixture.server).run();
        const before = await service.snapshot();
        const current = before.notes.find((item) => item.id === note.id)!;
        for (const changed of [
          { ...current, authorId: otherAuthor.id },
          { ...current, typeId: TYPE_TECHNICAL },
        ]) {
          await assert.rejects(
            service.importCsv(notesToCsv([csvNote('new-before-invalid'), changed], before.types)),
            /Тип и автор .* неизменны/,
          );
          assert.deepEqual(await service.snapshot(), before);
          service = await fixture.open(0);
          assert.deepEqual(await service.snapshot(), before);
        }
      }
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: frees titles before assigning them and rejects cyclic renames without changing the queue`, async () => {
    const fixture = await syncFixture(kind);
    const transport: SyncTransport = {
      pull: (cursor) => fixture.server.pull(cursor),
      push: async (op) => {
        const current = new Map(
          fixture.server.changes
            .filter((change) => change.entity === 'note')
            .map((change) => [change.record.id, change.record as Note]),
        );
        const note = op.record as Note;
        if (
          op.entity === 'note' &&
          note.title &&
          [...current.values()].some(
            (other) => !other.deletedAt && other.id !== note.id && other.title === note.title,
          )
        )
          return { status: 'rejected', message: 'Заголовок занят.' };
        return fixture.server.push(op);
      },
    };
    try {
      let service = await fixture.open(0);
      fixture.clocks[0] = '2036-12-06T12:00:00Z';
      const a = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'A',
        text: '',
        textFormat: 'plain',
      });
      fixture.clocks[0] = '2036-12-06T12:01:00Z';
      const b = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'B',
        parentId: a.id,
        text: '',
        textFormat: 'plain',
      });
      await new SyncClient(service.store, transport).run();
      const before = await service.snapshot();
      const first = before.notes.find((note) => note.id === a.id)!;
      const second = before.notes.find((note) => note.id === b.id)!;
      await assert.rejects(
        service.importCsv(
          notesToCsv(
            [
              { ...first, title: 'B' },
              { ...second, title: 'A' },
            ],
            before.types,
          ),
        ),
        /циклические зависимости/,
      );
      assert.deepEqual(await service.snapshot(), before);

      assert.deepEqual(
        await service.importCsv(
          notesToCsv(
            [
              { ...first, title: 'B' },
              { ...second, title: 'C' },
            ],
            before.types,
          ),
        ),
        { added: 0, updated: 2, unchanged: 0 },
      );
      const imported = await service.snapshot();
      service = await fixture.open(0);
      assert.deepEqual(await service.snapshot(), imported);
      await new SyncClient(service.store, transport).run();
      const after = await service.snapshot();
      assert.equal(after.operations.length, 0);
      assert.deepEqual(after.syncIssues, []);
      assert.equal(after.notes.find((note) => note.id === a.id)!.title, 'B');
      assert.equal(after.notes.find((note) => note.id === b.id)!.title, 'C');
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: imports out-of-order hierarchy and typed fields without duplicating queue on re-import`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      await service.saveType({
        name: 'custom-import',
        color: '#e8f4fd',
        icon: '📦',
        referenceable: true,
        hierarchical: false,
        searchSymbol: '%',
        fields: [
          { id: 'f-num', name: 'Число', valueType: 'number', required: false },
          { id: 'f-bool', name: 'Флаг', valueType: 'boolean', required: true },
          { id: 'f-date', name: 'Дата', valueType: 'date', required: false },
        ],
      });
      const snapshot = await service.snapshot();
      const customType = snapshot.types.find((type) => type.name === 'custom-import')!;
      const closedAt = '2036-12-05T08:00:00.000Z';
      const rows = [
        csvNote('child-task', {
          typeId: TYPE_TASK,
          title: 'Дочерняя задача',
          parentId: 'parent-task',
          createdAt: '2036-12-05T09:00:00.000Z',
          fieldValues: { 'field-closed': false },
        }),
        csvNote('closed-task', {
          typeId: TYPE_TASK,
          title: 'Уже закрыта',
          parentId: null,
          createdAt: closedAt,
          fieldValues: { 'field-closed': true },
        }),
        csvNote('parent-task', {
          typeId: TYPE_TASK,
          title: 'Родительская задача',
          parentId: null,
          createdAt: '2036-12-05T11:00:00.000Z',
          fieldValues: { 'field-closed': false },
        }),
        csvNote('custom-1', {
          typeId: customType.id,
          title: 'Запись с полями',
          text: 'Связи: [[parent-task]] и [[child-task]].',
          createdAt: '2036-12-05T12:00:00.000Z',
          fieldValues: { 'f-num': 0, 'f-bool': true, 'f-date': '2036-12-10' },
        }),
      ];
      const csv = notesToCsv(rows, [...snapshot.types, customType]);
      const queueBefore = snapshot.operations.length;
      assert.deepEqual(await service.importCsv(csv), { added: 4, updated: 0, unchanged: 0 });

      const after = await service.snapshot();
      assert.equal(after.operations.length, queueBefore + 4);
      for (const id of ['child-task', 'closed-task', 'parent-task', 'custom-1']) {
        const note = after.notes.find((item) => item.id === id)!;
        assert.equal(note.revisionId, null);
        assert.equal(note.deviceId, 'device-export');
        const op = after.operations.find((item) => item.entityId === id)!;
        assert.equal(op.baseRevisionId, null);
        assert.equal(op.record.revisionId, null);
      }
      // Import must not append a completion date to already closed tasks.
      assert.equal(after.notes.find((item) => item.id === 'closed-task')?.title, 'Уже закрыта');
      assert.deepEqual(after.notes.find((item) => item.id === 'custom-1')?.fieldValues, {
        'f-num': 0,
        'f-bool': true,
        'f-date': '2036-12-10',
      });
      assert.deepEqual(
        after.references.filter((ref) => ref.sourceId === 'custom-1'),
        [
          { sourceId: 'custom-1', targetId: 'child-task' },
          { sourceId: 'custom-1', targetId: 'parent-task' },
        ],
      );

      assert.deepEqual(await service.importCsv(csv), { added: 0, updated: 0, unchanged: 4 });
      assert.equal((await service.snapshot()).operations.length, queueBefore + 4);
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: updates existing notes using local revisionId and createdAt so sync has no conflicts`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      await new SyncClient(service.store, fixture.server).run();
      const localDraft = await service.saveNote({
        typeId: TYPE_NOTE,
        textFormat: 'plain',
        text: 'Черновик',
      });
      const synced = await service.snapshot();
      const serverTask = synced.notes.find((note) => note.id === 'task-demo')!;
      assert.ok(serverTask.revisionId);

      // File carries a stale server revision and a different createdAt; both must be ignored.
      const edited = [
        {
          ...serverTask,
          text: 'Обновлено из CSV',
          revisionId: 'stale-rev',
          createdAt: '2020-01-01T00:00:00.000Z',
        },
        {
          ...localDraft,
          text: 'Черновик из CSV',
          revisionId: 'other-device-rev',
          updatedAt: '2036-12-06T09:00:00.000Z',
        },
      ];
      assert.deepEqual(await service.importCsv(notesToCsv(edited, synced.types)), {
        added: 0,
        updated: 2,
        unchanged: 0,
      });
      const afterImport = await service.snapshot();
      const updatedTask = afterImport.notes.find((note) => note.id === 'task-demo')!;
      const updatedDraft = afterImport.notes.find((note) => note.id === localDraft.id)!;
      assert.equal(updatedTask.revisionId, serverTask.revisionId);
      assert.equal(updatedTask.createdAt, serverTask.createdAt);
      assert.equal(updatedTask.text, 'Обновлено из CSV');
      assert.equal(updatedTask.updatedAt, new Date(fixture.clocks[0]).toISOString());
      assert.equal(updatedDraft.revisionId, null);
      assert.equal(updatedDraft.createdAt, localDraft.createdAt);

      await new SyncClient(service.store, fixture.server).run();
      const afterSync = await service.snapshot();
      assert.equal(afterSync.operations.length, 0);
      assert.deepEqual(afterSync.syncIssues, []);
      const serverTaskAfter = fixture.server.changes.findLast(
        (change) => change.entity === 'note' && change.record.id === 'task-demo',
      )!.record as Note;
      assert.equal(serverTaskAfter.text, 'Обновлено из CSV');
      assert.notEqual(serverTaskAfter.revisionId, serverTask.revisionId);
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: imports an export onto a fresh device and pushes to an empty server without conflicts`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const first = await fixture.open(0);
      await first.saveNote({
        typeId: TYPE_TASK,
        title: 'Переносимая задача',
        textFormat: 'plain',
        text: 'Текст',
      });
      await new SyncClient(first.store, fixture.server).run();
      const exported = await first.snapshot();
      const csv = notesToCsv(exported.notes, exported.types);

      const second = await fixture.open(1);
      const emptyServer = new ServerModel();
      const result = await second.importCsv(csv);
      assert.equal(result.added, 1);
      assert.equal(result.updated, 3);
      await new SyncClient(second.store, emptyServer).run();
      const synced = await second.snapshot();
      assert.equal(synced.operations.length, 0);
      assert.deepEqual(synced.syncIssues, []);
      assert.ok(synced.notes.find((note) => note.title === 'Переносимая задача')?.revisionId);
    } finally {
      await fixture.close();
    }
  });

  it(`${kind}: rejects invalid CSV atomically without changing notes or queue`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const service = await fixture.open(0);
      const before = await service.snapshot();
      const types = before.types;
      const valid = csvNote('new-note', { text: 'Новая' });
      const cases: [Note[], RegExp][] = [
        [
          [csvNote('bad-type', { typeId: 'missing-type' })],
          /тип «missing-type» не найден локально/,
        ],
        [
          [
            csvNote('dup-title', {
              typeId: TYPE_TASK,
              title: 'Проверить локальное хранение',
              fieldValues: { 'field-closed': false },
            }),
          ],
          /Заголовок уже занят/,
        ],
        [
          [
            csvNote('cycle-a', {
              typeId: TYPE_TASK,
              title: 'A',
              parentId: 'cycle-b',
              fieldValues: { 'field-closed': false },
            }),
            csvNote('cycle-b', {
              typeId: TYPE_TASK,
              title: 'B',
              parentId: 'cycle-a',
              fieldValues: { 'field-closed': false },
            }),
          ],
          /Цикл в дереве/,
        ],
        [
          [
            csvNote('orphan', {
              typeId: TYPE_TASK,
              title: 'Сирота',
              parentId: 'missing-parent',
              fieldValues: { 'field-closed': false },
            }),
          ],
          /Родитель missing-parent/,
        ],
        [[valid, { ...valid, text: 'Дубль' }], /Повторяющийся ID/],
        [[csvNote('bad-author', { authorId: 'missing-user' })], /Автор missing-user/],
        [[csvNote('bad-interval', { startedAt: '2036-12-05T11:00:00.000Z' })], /Неверный интервал/],
      ];
      for (const [rows, pattern] of cases) {
        await assert.rejects(service.importCsv(notesToCsv(rows, types)), pattern);
        assert.deepEqual(await service.snapshot(), before);
      }
    } finally {
      await fixture.close();
    }
  });
}
