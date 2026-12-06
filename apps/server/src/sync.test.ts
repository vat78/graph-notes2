import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.js';
import type { ChangeOperation, Note, NoteType } from '@my-notes/shared/notes';
import type { PushResult } from '@my-notes/shared/sync';

const stamp = {
  createdAt: '2026-12-06T10:00:00Z',
  updatedAt: '2026-12-06T10:00:00Z',
  updatedById: 'user-demo',
  deviceId: 'device-a',
  revisionId: null,
  deletedAt: null,
};
const plain: NoteType = {
  ...stamp,
  id: 'type-note',
  name: 'Note',
  color: '#ffffff',
  icon: '📝',
  referenceable: false,
  hierarchical: false,
  searchSymbol: '#',
  fields: [],
};
const userType: NoteType = { ...plain, id: 'type-user', name: 'user', referenceable: true };
const user: Note = {
  ...stamp,
  id: 'user-demo',
  typeId: userType.id,
  title: 'User',
  authorId: 'user-demo',
  timestamp: stamp.createdAt,
  text: '',
  textFormat: 'plain',
  fieldValues: {},
};
const note: Note = { ...user, id: 'note-a', typeId: plain.id, title: undefined, text: 'first' };
function operation(
  record: Note | NoteType,
  entity: ChangeOperation['entity'] = 'note',
): ChangeOperation {
  return {
    operationId: crypto.randomUUID(),
    sequence: 1,
    entity,
    entityId: record.id,
    baseRevisionId: record.revisionId,
    record,
  };
}

test('HTTP exchange persists revisions, receipts and ordered tombstones across server restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notes-server-'));
  const databasePath = join(directory, 'server.sqlite');
  let app = createApp({ databasePath });
  const push = async (op: ChangeOperation): Promise<PushResult> => {
    const response = await app.inject({ method: 'POST', url: '/sync/operations', payload: op });
    assert.equal(response.statusCode, 200);
    return response.json();
  };
  try {
    for (const record of [plain, userType])
      assert.equal((await push(operation(record, 'noteType'))).status, 'accepted');
    assert.equal((await push(operation(user))).status, 'accepted');
    const create = operation(note);
    const accepted = await push(create);
    assert.equal(accepted.status, 'accepted');
    if (accepted.status !== 'accepted') throw new Error('Expected acceptance');
    assert.ok(accepted.change.record.revisionId);
    assert.equal(accepted.change.record.updatedAt, note.updatedAt);
    assert.deepEqual(await push(create), accepted);
    assert.equal(
      (await push({ ...create, record: { ...note, text: 'different payload' } })).status,
      'rejected',
    );
    assert.equal((await push(operation({ ...note, text: 'stale' }))).status, 'conflict');
    const updated = await push(operation({ ...(accepted.change.record as Note), text: 'second' }));
    assert.equal(updated.status, 'accepted');
    if (updated.status !== 'accepted') throw new Error('Expected acceptance');
    assert.notEqual(updated.change.record.revisionId, accepted.change.record.revisionId);
    const deletion = operation({
      ...(updated.change.record as Note),
      updatedAt: '2026-12-06T11:00:00Z',
      deletedAt: '2026-12-06T11:00:00Z',
    });
    const deleted = await push(deletion);
    assert.equal(deleted.status, 'accepted');
    await app.close();
    app = createApp({ databasePath });
    assert.deepEqual(await push(create), accepted);
    assert.deepEqual(await push(deletion), deleted);
    const response = await app.inject('/sync/changes?cursor=4');
    assert.deepEqual(
      response.json().changes.map((c: { sequence: number }) => c.sequence),
      [5, 6],
    );
    assert.equal(response.json().changes.at(-1).record.deletedAt, '2026-12-06T11:00:00Z');
    assert.equal(response.json().cursor, '6');
    assert.equal((await app.inject('/sync/changes?cursor=-1')).statusCode, 400);
    assert.equal(
      (await app.inject({ method: 'POST', url: '/sync/operations', payload: { record: {} } }))
        .statusCode,
      400,
    );
    const cors = await app.inject({
      method: 'OPTIONS',
      url: '/sync/operations',
      headers: {
        origin: 'https://localhost',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    assert.match(String(cors.headers['access-control-allow-methods']), /POST/);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('server enforces deletion rules, title uniqueness and pagination', async () => {
  const app = createApp({ databasePath: ':memory:' });
  const push = async (record: Note | NoteType, entity: ChangeOperation['entity'] = 'note') =>
    (
      await app.inject({
        method: 'POST',
        url: '/sync/operations',
        payload: operation(record, entity),
      })
    ).json() as PushResult;
  try {
    await push(plain, 'noteType');
    await push(userType, 'noteType');
    await push(user);
    const target = await push({ ...user, id: 'target', title: 'Target' });
    assert.equal(target.status, 'accepted');
    if (target.status !== 'accepted') throw new Error('Expected acceptance');
    await push({ ...note, id: 'ref', text: '[[target]]' });
    const blocked = await push({ ...(target.change.record as Note), deletedAt: stamp.updatedAt });
    assert.equal(blocked.status, 'rejected');
    assert.equal((await push({ ...user, id: 'other', title: 'Target' })).status, 'rejected');
    for (let i = 0; i < 102; i++)
      assert.equal((await push({ ...note, id: `page-${i}` })).status, 'accepted');
    const first = (await app.inject('/sync/changes?cursor=0')).json();
    assert.equal(first.changes.length, 100);
    assert.equal(first.hasMore, true);
    const next = (await app.inject(`/sync/changes?cursor=${first.cursor}`)).json();
    assert.equal(next.changes.length, 7);
    assert.equal(next.hasMore, false);
    assert.ok(next.changes.every((c: { sequence: number }) => c.sequence > Number(first.cursor)));
  } finally {
    await app.close();
  }
});

test('server blocks deleting parents and atomically tombstones entire technical notes with the target', async () => {
  const app = createApp({ databasePath: ':memory:' });
  const push = async (
    record: Note | NoteType,
    entity: ChangeOperation['entity'] = 'note',
  ): Promise<PushResult> =>
    (
      await app.inject({
        method: 'POST',
        url: '/sync/operations',
        payload: operation(record, entity),
      })
    ).json();
  const accept = async (record: Note | NoteType, entity: ChangeOperation['entity'] = 'note') => {
    const result = await push(record, entity);
    assert.equal(result.status, 'accepted');
    if (result.status !== 'accepted') throw new Error('Expected acceptance');
    return result.change.record as Note;
  };
  try {
    await accept(plain, 'noteType');
    await accept(userType, 'noteType');
    await accept(user);
    await accept({ ...plain, id: 'type-technical', name: 'technical' }, 'noteType');
    await accept({ ...userType, id: 'type-tree', name: 'tree', hierarchical: true }, 'noteType');
    const parent = await accept({
      ...user,
      id: 'parent',
      typeId: 'type-tree',
      title: 'Parent',
      parentId: null,
    });
    await accept({ ...parent, id: 'child', revisionId: null, title: 'Child', parentId: parent.id });
    assert.equal((await push({ ...parent, deletedAt: stamp.updatedAt })).status, 'rejected');
    const target = await accept(note);
    const technical = await accept({
      ...note,
      id: 'history',
      typeId: 'type-technical',
      text: `History [[${target.id}]] [[parent]]`,
    });
    const deleting = operation({
      ...target,
      updatedAt: '2026-12-06T12:00:00Z',
      deletedAt: '2026-12-06T12:00:00Z',
      deviceId: 'device-b',
    });
    const first = (
      await app.inject({ method: 'POST', url: '/sync/operations', payload: deleting })
    ).json() as PushResult;
    assert.equal(first.status, 'accepted');
    const duplicate = (
      await app.inject({ method: 'POST', url: '/sync/operations', payload: deleting })
    ).json();
    assert.deepEqual(duplicate, first);
    const changes = (await app.inject('/sync/changes?cursor=9')).json().changes as {
      record: Note;
    }[];
    assert.equal(changes.length, 2);
    assert.deepEqual(
      changes.map((c) => c.record.id),
      [technical.id, target.id],
    );
    for (const { record } of changes) {
      assert.equal(record.updatedAt, '2026-12-06T12:00:00Z');
      assert.equal(record.deletedAt, record.updatedAt);
      assert.equal(record.deviceId, 'device-b');
    }
    assert.equal(changes[0].record.text, technical.text);
  } finally {
    await app.close();
  }
});
