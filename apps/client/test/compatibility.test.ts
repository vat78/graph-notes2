import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalNotes, TYPE_NOTE, TYPE_TASK } from '@my-notes/shared/local-notes';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';
import { compareNotesNewestFirst } from '../src/note-order.ts';

test('initializes and queues edits when only getRandomValues is available', async () => {
  let store = new IndexedDbStore(`my-notes-http-test-${crypto.randomUUID()}`);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues } });
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const type = await service.saveType({
      name: 'HTTP type',
      color: '#ffffff',
      icon: '📌',
      referenceable: false,
      hierarchical: false,
      searchSymbol: '#',
      fields: [],
    });
    const note = await service.saveNote({
      typeId: type.id,
      text: 'HTTP note',
      textFormat: 'plain',
    });
    await service.saveNote({ ...note, text: 'Edited without randomUUID' }, note.id);
    await service.saveNote(
      {
        typeId: TYPE_TASK,
        title: 'Edited task',
        text: '',
        textFormat: 'plain',
        fieldValues: { 'field-closed': false },
      },
      'task-demo',
    );
    const before = await service.snapshot();
    assert.equal(before.operations.length, 12);
    const ids = [
      before.deviceId!,
      type.id,
      note.id,
      ...before.operations.map((op) => op.operationId),
      ...before.notes
        .filter((n) => !['user-demo', 'task-demo', 'note-demo'].includes(n.id))
        .map((n) => n.id),
    ];
    for (const id of ids)
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(
      new Set(before.operations.map((op) => op.operationId)).size,
      before.operations.length,
    );
    await store.close();
    store = new IndexedDbStore(store.db.name);
    const reopened = new LocalNotes(store);
    await reopened.initialize();
    assert.deepEqual(await reopened.snapshot(), before);
    await reopened.saveNote({ typeId: TYPE_NOTE, text: 'After reopening', textFormat: 'plain' });
    assert.equal((await reopened.snapshot()).operations.length, 13);
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
    await store.close();
    await store.db.delete();
  }
});

test('orders saved notes by instant across time zones and breaks ties by ID', async () => {
  const store = new IndexedDbStore(`my-notes-order-test-${crypto.randomUUID()}`);
  try {
    const service = new LocalNotes(store);
    await service.initialize();
    const input = { typeId: TYPE_NOTE, text: '', textFormat: 'plain' as const };
    const earlier = await service.saveNote({ ...input, timestamp: '2026-12-05T10:00:00+03:00' });
    const later = await service.saveNote({ ...input, timestamp: '2026-12-05T08:00:00Z' });
    const sameInstant = await service.saveNote({
      ...input,
      timestamp: '2026-12-05T03:00:00-05:00',
    });
    const ids = new Set([earlier.id, later.id, sameInstant.id]);
    const actual = (await service.snapshot()).notes
      .filter((note) => ids.has(note.id))
      .sort(compareNotesNewestFirst);
    assert.deepEqual(
      actual.map((note) => note.id),
      [...[later.id, sameInstant.id].sort(), earlier.id],
    );
  } finally {
    await store.close();
    await store.db.delete();
  }
});
