import 'fake-indexeddb/auto';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dexie } from 'dexie';
import {
  LocalNotes,
  DEMO_USER,
  TYPE_NOTE,
  TYPE_TASK,
  TYPE_PAGE,
  TYPE_CHECK,
  TYPE_USER,
  TYPE_TECHNICAL,
} from '@my-notes/shared/local-notes';
import type { LocalStore, Note } from '@my-notes/shared/notes';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';
import { SqliteStore } from '../src/storage/sqlite.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  describe(kind, () => {
    let directory: string;
    let store: LocalStore;
    let service: LocalNotes;
    const name = `my-notes-test-${crypto.randomUUID()}`;
    async function open(): Promise<LocalStore> {
      if (kind === 'IndexedDB') return new IndexedDbStore(name);
      const db = new DatabaseSync(join(directory, 'test.sqlite'));
      return SqliteStore.open({
        execute: async (sql) => {
          db.exec(sql);
        },
        run: async (sql, values) => {
          db.prepare(sql).run(...values);
        },
        query: async (sql, values = []) => db.prepare(sql).all(...values),
        begin: async () => {
          db.exec('BEGIN IMMEDIATE');
        },
        commit: async () => {
          db.exec('COMMIT');
        },
        rollback: async () => {
          db.exec('ROLLBACK');
        },
        close: async () => {
          db.close();
        },
      });
    }
    before(async () => {
      directory = await mkdtemp(join(tmpdir(), 'my-notes-'));
      store = await open();
      service = new LocalNotes(store);
      await Promise.all([service.initialize(), service.initialize()]);
    });
    after(async () => {
      await store.close();
      if (kind === 'IndexedDB') await new IndexedDbStore(name).db.delete();
      await rm(directory, { recursive: true, force: true });
    });
    it('seeds once, with stable identity and a queued snapshot for every entity', async () => {
      const data = await service.snapshot();
      assert.equal(data.notes.length, 3);
      assert.equal(data.types.length, 10);
      assert.equal(data.operations.length, 13);
      assert.equal(data.notes.find((n) => n.id === DEMO_USER)?.authorId, DEMO_USER);
      assert.ok(data.deviceId);
      for (const [name, hierarchical, searchSymbol] of [
        ['person', false, '@'],
        ['tag', true, '#'],
        ['contact', false, '@'],
        ['firm', true, '^'],
        ['page', false, '~'],
        ['check', false, '%'],
      ] as const) {
        const type = data.types.find((t) => t.name === name)!;
        assert.equal(type.referenceable, true);
        assert.equal(type.hierarchical, hierarchical);
        assert.equal(type.searchSymbol, searchSymbol);
        assert.deepEqual(type.fields, []);
      }
      assert.equal(data.types.find((t) => t.id === TYPE_TASK)?.searchSymbol, '&');
      assert.deepEqual(
        data.operations.map((o) => o.sequence),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
      );
      for (const operation of data.operations) {
        assert.equal(operation.baseRevisionId, null);
        assert.equal(operation.record.id, operation.entityId);
        assert.equal(operation.record.deviceId, data.deviceId);
      }
    });
    it('creates, reads and edits types and notes, preserving nested values and immutable operation payloads', async () => {
      const type = await service.saveType({
        name: 'custom-person',
        color: '#e8f4fd',
        icon: '👤',
        referenceable: true,
        hierarchical: false,
        searchSymbol: '#',
        fields: [
          { id: 'birthday', name: 'Дата рождения', valueType: 'date', required: false },
          {
            id: 'active',
            name: 'Активен',
            valueType: 'boolean',
            required: true,
            defaultValue: false,
          },
          { id: 'score', name: 'Оценка', valueType: 'number', required: true, defaultValue: 0 },
          { id: 'text', name: 'Строка', valueType: 'string', required: false, defaultValue: 'now' },
          { id: 'date', name: 'Сегодня', valueType: 'date', required: false, defaultValue: 'now' },
          {
            id: 'time',
            name: 'Сейчас',
            valueType: 'datetime',
            required: false,
            defaultValue: 'now',
          },
        ],
      });
      const note = await service.saveNote({
        typeId: type.id,
        title: 'Иван',
        text: '<b>Тест</b>',
        textFormat: 'html',
        fieldValues: { birthday: '1990-04-12' },
      });
      assert.equal(note.fieldValues.active, false);
      assert.equal(note.fieldValues.score, 0);
      assert.equal(note.fieldValues.text, 'now');
      assert.match(String(note.fieldValues.date), /^\d{4}-\d{2}-\d{2}$/);
      assert.match(String(note.fieldValues.time), /[+-]\d{2}:\d{2}$/);
      assert.equal('parentId' in note, false);
      const updatedType = await service.saveType({ ...type, color: '#abcdef' }, type.id);
      const updated = await service.saveNote(
        { ...note, title: 'Иван Петров', text: 'После изменения', textFormat: 'markdown' },
        note.id,
      );
      assert.equal(updated.createdAt, note.createdAt);
      assert.equal(updated.authorId, note.authorId);
      const data = await service.snapshot();
      assert.deepEqual(
        data.notes.find((n) => n.id === note.id),
        updated,
      );
      assert.deepEqual(
        data.types.find((t) => t.id === type.id),
        updatedType,
      );
      const ops = data.operations.filter((o) => o.entityId === note.id);
      assert.equal(ops.length, 2);
      assert.equal((ops[0].record as Note).title, 'Иван');
      assert.equal((ops[1].record as Note).title, 'Иван Петров');
      assert.equal((ops[0].record as Note).fieldValues.time, updated.fieldValues.time);
      assert.ok(
        data.notes.some((n) => n.typeId === TYPE_TECHNICAL && n.text.includes(`[[${note.id}]]`)),
      );
    });
    it('preserves server base revision and original author when recording a local edit', async () => {
      const note = await service.saveNote({
        typeId: TYPE_NOTE,
        text: 'Основа',
        textFormat: 'plain',
      });
      await store.transaction(async (tx) => {
        await tx.putNote({ ...note, revisionId: 'rev-10', authorId: 'original-author' });
      });
      const edited = await service.saveNote(
        { typeId: TYPE_NOTE, text: 'Локальная правка', textFormat: 'plain' },
        note.id,
      );
      assert.equal(edited.revisionId, 'rev-10');
      assert.equal(edited.authorId, 'original-author');
      assert.equal(edited.updatedById, DEMO_USER);
      const operation = (await service.snapshot()).operations
        .filter((o) => o.entityId === note.id)
        .at(-1)!;
      assert.equal(operation.baseRevisionId, 'rev-10');
    });
    it('rejects invalid input without leaving data or operations', async () => {
      const original = await service.snapshot();
      const invalid = [
        { typeId: 'missing', text: '', textFormat: 'plain' as const },
        { typeId: TYPE_NOTE, text: '', textFormat: 'plain' as const, title: 'Лишний' },
        { typeId: TYPE_NOTE, text: '', textFormat: 'plain' as const, parentId: null },
        { typeId: TYPE_TASK, text: '', textFormat: 'plain' as const },
        {
          typeId: TYPE_TASK,
          title: 'Проверить локальное хранение',
          text: '',
          textFormat: 'plain' as const,
        },
        {
          typeId: TYPE_TASK,
          title: 'Неверное поле',
          text: '',
          textFormat: 'plain' as const,
          fieldValues: { 'field-closed': 'false' },
        },
        {
          typeId: TYPE_TASK,
          title: 'Несуществующая дата',
          text: '',
          textFormat: 'plain' as const,
          fieldValues: { 'field-due-date': '2026-02-30' },
        },
        {
          typeId: TYPE_TASK,
          title: 'Чужой родитель',
          text: '',
          textFormat: 'plain' as const,
          parentId: DEMO_USER,
        },
        { typeId: TYPE_NOTE, text: '', textFormat: 'plain' as const, timestamp: '2026-12-05' },
      ];
      for (const input of invalid) await assert.rejects(service.saveNote(input));
      const userType = original.types.find((t) => t.id === TYPE_USER)!;
      await assert.rejects(service.saveType({ ...userType, referenceable: false }, TYPE_USER));
      await assert.rejects(service.saveType({ ...userType, name: 'Другое имя' }, TYPE_USER));
      await assert.rejects(service.saveType({ ...userType }, 'missing'));
      assert.deepEqual(await service.snapshot(), original);
    });
    it('prevents cycles and records parent changes in the same transaction', async () => {
      const parent = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Родитель',
        text: '',
        textFormat: 'plain',
      });
      const child = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Ребёнок',
        parentId: parent.id,
        text: '',
        textFormat: 'plain',
      });
      assert.equal(child.fieldValues['field-closed'], false);
      assert.equal(parent.parentId, null);
      const original = await service.snapshot();
      await assert.rejects(service.saveNote({ ...parent, parentId: child.id }, parent.id), /Цикл/);
      assert.deepEqual(await service.snapshot(), original);
      assert.ok(
        original.notes.some(
          (n) =>
            n.typeId === TYPE_TECHNICAL &&
            n.text.includes(`У [[${parent.id}]] добавлена подзадача [[${child.id}]]`),
        ),
      );
    });
    it('appends the local ISO date when a task is completed without duplicating it on later edits', async () => {
      const now = new Date(2026, 11, 9, 0, 30);
      const clocked = new LocalNotes(
        store,
        () => crypto.randomUUID(),
        () => now,
      );
      const open = await clocked.saveNote({
        typeId: TYPE_TASK,
        title: 'Позвонить врачу',
        text: '',
        textFormat: 'plain',
      });
      assert.equal(open.title, 'Позвонить врачу');
      const closed = await clocked.saveNote(
        {
          ...open,
          title: '  Позвонить врачу  ',
          fieldValues: { 'field-closed': true },
        },
        open.id,
      );
      assert.equal(closed.title, 'Позвонить врачу 2026-12-09');
      const history = (await clocked.snapshot()).notes.filter(
        (n) => n.typeId === TYPE_TECHNICAL && n.text.includes(`[[${open.id}]]`),
      );
      assert.ok(
        history.some(
          (n) =>
            n.text.includes('"Позвонить врачу" → "Позвонить врачу 2026-12-09"') &&
            n.text.includes('fieldValues: {"field-closed":false} → {"field-closed":true}'),
        ),
      );

      const edited = await clocked.saveNote(
        { ...closed, text: 'Уточнить время приёма' },
        closed.id,
      );
      assert.equal(edited.title, 'Позвонить врачу 2026-12-09');
      const reopened = await clocked.saveNote(
        { ...edited, fieldValues: { 'field-closed': false } },
        edited.id,
      );
      assert.equal(reopened.title, 'Позвонить врачу 2026-12-09');
      const reclosed = await clocked.saveNote(
        { ...reopened, fieldValues: { 'field-closed': true } },
        reopened.id,
      );
      assert.equal(reclosed.title, 'Позвонить врачу 2026-12-09');

      const sameDay = await clocked.saveNote({
        typeId: TYPE_TASK,
        title: 'Позвонить врачу',
        text: '',
        textFormat: 'plain',
      });
      const beforeConflict = await clocked.snapshot();
      await assert.rejects(
        clocked.saveNote({ ...sameDay, fieldValues: { 'field-closed': true } }, sameDay.id),
        /Заголовок уже занят/,
      );
      assert.deepEqual(await clocked.snapshot(), beforeConflict);

      const invalidSuffix = await clocked.saveNote({
        typeId: TYPE_TASK,
        title: 'Отчёт 2026-02-30',
        text: '',
        textFormat: 'plain',
        fieldValues: { 'field-closed': true },
      });
      assert.equal(invalidSuffix.title, 'Отчёт 2026-02-30 2026-12-09');
      const plannedSuffix = await clocked.saveNote({
        typeId: TYPE_TASK,
        title: 'Встреча 2026-12-10',
        text: '',
        textFormat: 'plain',
        fieldValues: { 'field-closed': true },
      });
      assert.equal(plannedSuffix.title, 'Встреча 2026-12-10');
    });
    it('enforces deletion restrictions and atomically tombstones technical history', async () => {
      const before = await service.snapshot();
      await assert.rejects(service.checkNoteDeletion('task-demo'), /входящие ссылки/);
      await assert.rejects(service.deleteNote('task-demo'), /входящие ссылки/);
      const parent = before.notes.find((n) => n.title === 'Родитель')!;
      await assert.rejects(service.checkNoteDeletion(parent.id), /дочерние/);
      await assert.rejects(service.deleteNote(parent.id), /дочерние/);
      await assert.rejects(service.checkNoteDeletion(DEMO_USER), /пользователь/);
      await assert.rejects(service.deleteNote(DEMO_USER), /пользователь/);
      assert.deepEqual(await service.snapshot(), before);
      const target = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Удаляемая задача',
        text: '',
        textFormat: 'plain',
      });
      await service.saveNote({ ...target, title: 'Переименована перед удалением' }, target.id);
      const eligible = await service.snapshot();
      await service.checkNoteDeletion(target.id);
      assert.deepEqual(await service.snapshot(), eligible);
      const lateLink = await service.saveNote({
        typeId: TYPE_NOTE,
        text: `Ссылка после проверки [[${target.id}]]`,
        textFormat: 'plain',
      });
      const linked = await service.snapshot();
      await assert.rejects(service.deleteNote(target.id), /входящие ссылки/);
      assert.deepEqual(await service.snapshot(), linked);
      await service.deleteNote(lateLink.id);
      const saved = await service.snapshot();
      const failing = new LocalNotes(store, () => saved.operations[0].operationId);
      await assert.rejects(failing.deleteNote(target.id));
      assert.deepEqual(await service.snapshot(), saved);
      await service.deleteNote(target.id);
      const after = await service.snapshot();
      assert.ok(
        !after.notes.some((n) => n.id === target.id || n.text.includes(`[[${target.id}]]`)),
      );
      const operations = after.operations.slice(saved.operations.length);
      assert.equal(operations.length, 2);
      assert.equal(operations[0].entityId, target.id);
      assert.ok(operations.every((op) => op.record.deletedAt === op.record.updatedAt));
    });
    it('rolls back a note or type update and sequence if queue insertion fails', async () => {
      const original = await service.snapshot();
      // The queue's PK rejects the duplicate only after the record was written.
      const failing = new LocalNotes(store, () => original.operations[0].operationId);
      await assert.rejects(
        failing.saveNote(
          {
            typeId: TYPE_NOTE,
            text: 'Не должно сохраниться [[rollback-only]]',
            textFormat: 'plain',
          },
          'note-demo',
        ),
      );
      assert.deepEqual(await service.snapshot(), original);
      const type = original.types.find((t) => t.id === TYPE_TASK)!;
      await assert.rejects(failing.saveType({ ...type, color: '#000000' }, type.id));
      assert.deepEqual(await service.snapshot(), original);
      let calls = 0;
      const failHistory = new LocalNotes(store, () =>
        ++calls === 3 ? original.operations[0].operationId : crypto.randomUUID(),
      );
      // Main operation and technical note are written before failing its queue insert.
      await assert.rejects(
        failHistory.saveNote(
          {
            typeId: TYPE_TASK,
            title: 'Изменённый заголовок',
            text: '',
            textFormat: 'plain',
            fieldValues: { 'field-closed': false },
          },
          'task-demo',
        ),
      );
      assert.deepEqual(await service.snapshot(), original);
    });
    it('serializes concurrent writes without losing queue entries', async () => {
      const before = await service.snapshot();
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          service.saveNote({ typeId: TYPE_NOTE, text: `Параллельно ${i}`, textFormat: 'plain' }),
        ),
      );
      const after = await service.snapshot();
      assert.equal(after.notes.length, before.notes.length + 8);
      assert.equal(after.operations.length, before.operations.length + 8);
      assert.equal(new Set(after.operations.map((o) => o.sequence)).size, after.operations.length);
    });
    it('replaces the derived index atomically, retaining missing targets and omitting escapes/code/duplicates', async () => {
      const note = await service.saveNote({
        typeId: TYPE_NOTE,
        text: String.raw`[[missing]] [[missing]] \[[escaped]]`,
        textFormat: 'plain',
      });
      const refs = async () =>
        (await service.snapshot()).references.filter((ref) => ref.sourceId === note.id);
      assert.deepEqual(await refs(), [{ sourceId: note.id, targetId: 'missing' }]);
      await service.saveNote(
        { ...note, text: '`[[missing]]` [[task-demo]]', textFormat: 'markdown' },
        note.id,
      );
      assert.deepEqual(await refs(), [{ sourceId: note.id, targetId: 'task-demo' }]);
      const snapshot = await service.snapshot();
      assert.ok(
        snapshot.references.some(
          (ref) => ref.sourceId === 'note-demo' && ref.targetId === 'task-demo',
        ),
      );
      assert.ok(
        snapshot.references.some(
          (ref) => snapshot.notes.find((n) => n.id === ref.sourceId)?.typeId === TYPE_TECHNICAL,
        ),
      );
      const failing = new LocalNotes(store, () => snapshot.operations[0].operationId);
      await assert.rejects(failing.saveNote({ ...note, text: '[[rollback-only]]' }, note.id));
      assert.deepEqual(await service.snapshot(), snapshot);
      await store.transaction((tx) => tx.putNote({ ...note, deletedAt: note.updatedAt }));
      assert.deepEqual(await refs(), []);
    });
    it('persists project colors and queued updates across reopen and supports clearing', async () => {
      if (kind === 'SQLite') {
        const legacy = await service.snapshot();
        await store.close();
        const db = new DatabaseSync(join(directory, 'test.sqlite'));
        db.exec(`
          ALTER TABLE notes DROP COLUMN taskColor;
          ALTER TABLE operations DROP COLUMN clearTaskColor;
          PRAGMA user_version = 4;
        `);
        db.close();
        store = await open();
        service = new LocalNotes(store);
        assert.deepEqual(await service.snapshot(), legacy);
      }
      const project = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Проект с цветом',
        taskColor: '#466fb2',
        text: '',
        textFormat: 'plain',
      });
      const { taskColor: _color, ...input } = project;
      await service.saveNote({ ...input, title: 'Другой заголовок проекта' }, project.id);
      const before = await service.snapshot();
      await store.close();
      store = await open();
      service = new LocalNotes(store);
      assert.deepEqual(await service.snapshot(), before);
      const saved = before.notes.find((note) => note.id === project.id)!;
      assert.equal(saved.taskColor, '#466fb2');
      const update = before.operations.findLast((op) => op.entityId === project.id)!;
      assert.equal((update.record as Note).taskColor, '#466fb2');
      await assert.rejects(
        service.saveNote({ ...input, taskColor: 'red' }, project.id),
        /Цвет проекта/,
      );
      assert.deepEqual(await service.snapshot(), before);
      const cleared = await service.saveNote({ ...saved, taskColor: null }, saved.id, saved);
      assert.equal(cleared.taskColor, undefined);
      await store.close();
      store = await open();
      service = new LocalNotes(store);
      const reopened = await service.snapshot();
      assert.equal(reopened.notes.find((note) => note.id === project.id)?.taskColor, undefined);
      const reset = reopened.operations.findLast((op) => op.entityId === project.id)!;
      assert.equal(reset.clearTaskColor, true);
      assert.equal((reset.record as Note).taskColor, undefined);
    });
    if (kind === 'SQLite')
      it('upgrades v2 notes without touching legacy records or queued snapshots', async () => {
        // The pre-interval database has no startedAt column at all.
        const before = await service.snapshot();
        await store.close();
        const db = new DatabaseSync(join(directory, 'test.sqlite'));
        db.exec(
          'ALTER TABLE notes DROP COLUMN startedAt; ALTER TABLE notes DROP COLUMN "check"; PRAGMA user_version = 2;',
        );
        db.close();
        store = await open();
        service = new LocalNotes(store);
        const after = await service.snapshot();
        assert.deepEqual(after.operations, before.operations);
        assert.deepEqual(
          after.notes,
          before.notes.map(({ startedAt: _start, ...note }) => note),
        );
        await store.close();
        store = await open();
        service = new LocalNotes(store);
        assert.deepEqual(await service.snapshot(), after);
      });
    it('backfills version 1 storage without changing records or queued operation snapshots', async () => {
      const before = await service.snapshot();
      if (kind === 'SQLite') {
        await store.close();
        const db = new DatabaseSync(join(directory, 'test.sqlite'));
        db.exec('DROP TABLE noteReferences; PRAGMA user_version = 1;');
        db.close();
        store = await open();
        service = new LocalNotes(store);
        assert.deepEqual(await service.snapshot(), before);
      } else {
        const legacyName = `${name}-legacy`;
        const db = new Dexie(legacyName);
        db.version(1).stores({
          notes: 'id, typeId, parentId, title, timestamp',
          noteTypes: 'id, name',
          operations: 'operationId, &sequence, entityId',
          meta: 'id',
        });
        await db.table('notes').bulkPut(before.notes);
        await db.table('noteTypes').bulkPut(before.types);
        await db.table('operations').bulkPut(before.operations);
        await db.table('meta').put({ id: 'deviceId', value: before.deviceId });
        db.close();
        const upgraded = new IndexedDbStore(legacyName);
        try {
          assert.deepEqual(await new LocalNotes(upgraded).snapshot(), before);
        } finally {
          await upgraded.close();
          await upgraded.db.delete();
        }
      }
    });
    for (const version of ['1', '2', '3', '4']) {
      it(`upgrades default types from version ${version} atomically and only once`, async () => {
        await store.transaction(async (tx) => {
          const task = (await tx.getType(TYPE_TASK))!;
          await tx.putType({
            ...task,
            searchSymbol: version === '1' ? '#' : '$',
            revisionId: 'server-task-revision',
          });
          await tx.putMeta('defaultTypesVersion', version);
        });
        await store.close();
        const addedIds =
          version === '1'
            ? ['type-person', 'type-tag', 'type-contact', 'type-firm', TYPE_PAGE, TYPE_CHECK]
            : version === '2'
              ? ['type-firm', TYPE_PAGE, TYPE_CHECK]
              : version === '3'
                ? [TYPE_PAGE, TYPE_CHECK]
                : [TYPE_CHECK];
        if (kind === 'SQLite') {
          const db = new DatabaseSync(join(directory, 'test.sqlite'));
          for (const id of addedIds) {
            db.prepare('DELETE FROM noteTypes WHERE id = ?').run(id);
            db.prepare('DELETE FROM operations WHERE entityId = ?').run(id);
          }
          db.close();
        } else {
          const db = new IndexedDbStore(name).db;
          await db.transaction('rw', db.table('noteTypes'), db.table('operations'), async () => {
            await db.table('noteTypes').bulkDelete(addedIds);
            await db.table('operations').where('entityId').anyOf(addedIds).delete();
          });
          db.close();
        }
        store = await open();
        service = new LocalNotes(store);
        const before = await service.snapshot();
        // Duplicate operation IDs force a queue failure: all type writes must roll back.
        const failing = new LocalNotes(store, () => before.operations[0].operationId);
        await assert.rejects(failing.initialize());
        assert.deepEqual(await service.snapshot(), before);
        assert.equal(await store.transaction((tx) => tx.getMeta('defaultTypesVersion')), version);
        await service.initialize();
        const upgraded = await service.snapshot();
        assert.deepEqual(upgraded.notes, before.notes);
        assert.deepEqual(upgraded.references, before.references);
        assert.equal(upgraded.deviceId, before.deviceId);
        assert.deepEqual(upgraded.operations.slice(0, before.operations.length), before.operations);
        const added = upgraded.operations.slice(before.operations.length);
        assert.deepEqual(
          added.map((op) => op.entityId),
          version === '1' ? [...addedIds, TYPE_TASK] : addedIds,
        );
        assert.equal(added.at(-1)!.baseRevisionId, version === '1' ? 'server-task-revision' : null);
        assert.equal(await store.transaction((tx) => tx.getMeta('defaultTypesVersion')), '5');
        const page = upgraded.types.find((t) => t.id === TYPE_PAGE)!;
        assert.equal(page.name, 'page');
        assert.equal(page.searchSymbol, '~');
        assert.equal(page.referenceable, true);
        assert.equal(page.hierarchical, false);
        assert.deepEqual(page.fields, []);
        await assert.rejects(
          service.saveType({ ...page, hierarchical: true }, page.id),
          /фиксированы/,
        );
        const firm = upgraded.types.find((t) => t.id === 'type-firm')!;
        assert.equal(firm.searchSymbol, '^');
        assert.equal(firm.referenceable, true);
        assert.equal(firm.hierarchical, true);
        assert.equal(Object.hasOwn(firm, 'sinceVersion'), false);
        const previousTask = before.types.find((t) => t.id === TYPE_TASK)!;
        const task = upgraded.types.find((t) => t.id === TYPE_TASK)!;
        assert.equal(task.searchSymbol, version === '1' ? '&' : '$');
        if (version !== '1') assert.deepEqual(task, previousTask);
        assert.equal(task.createdAt, previousTask.createdAt);
        assert.equal(task.revisionId, previousTask.revisionId);
        assert.deepEqual(task.fields, previousTask.fields);
        // A later user edit must survive subsequent launches.
        await service.saveType({ ...task, searchSymbol: '$' }, task.id);
        const edited = await service.snapshot();
        await store.close();
        store = await open();
        service = new LocalNotes(store);
        await Promise.all([service.initialize(), service.initialize()]);
        assert.deepEqual(await service.snapshot(), edited);
      });
    }
    it('retains records, identity, operation IDs and snapshots after close/reopen and reseed', async () => {
      const before = await service.snapshot();
      await store.close();
      store = await open();
      service = new LocalNotes(store);
      await service.initialize();
      const after = await service.snapshot();
      const order = <T extends { id: string }>(items: T[]) =>
        items.sort((a, b) => a.id.localeCompare(b.id));
      assert.deepEqual(
        { ...after, notes: order(after.notes), types: order(after.types) },
        { ...before, notes: order(before.notes), types: order(before.types) },
      );
    });
  });
}
