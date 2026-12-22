import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from './server.js';
const apiToken = 'test-access-key-'.repeat(3);
const authorization = `Bearer ${apiToken}`;
import type { ChangeOperation, Note, NoteType } from '@my-notes/shared/notes';
import type { PushResult } from '@my-notes/shared/sync';
import { TYPE_CHECK, TYPE_TASK } from '@my-notes/shared/local-notes';
import { SyncStore } from './sync-store.js';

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

test('legacy task edits preserve project color and an explicit reset removes it', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  const push = (op: ChangeOperation) =>
    app.inject({
      headers: { authorization },
      method: 'POST',
      url: '/sync/operations',
      payload: op,
    });
  async function accept(op: ChangeOperation) {
    const response = await push(op);
    assert.equal(response.statusCode, 200);
    const result = response.json<PushResult>();
    assert.equal(result.status, 'accepted');
    return result.change;
  }
  try {
    await accept(operation(userType, 'noteType'));
    await accept(operation({ ...userType, id: TYPE_TASK, name: 'task' }, 'noteType'));
    await accept(operation(user));
    const { record } = await accept(
      operation({
        ...user,
        id: 'task-a',
        typeId: TYPE_TASK,
        title: 'Project',
        taskColor: '#466fb2',
      }),
    );
    const { taskColor, ...legacy } = record as Note;
    assert.equal(taskColor, '#466fb2');
    const update = operation({ ...legacy, text: 'Edited by an older client' });
    const edit = await accept(update);
    assert.equal((edit.record as Note).text, 'Edited by an older client');
    assert.equal((edit.record as Note).taskColor, taskColor);
    assert.deepEqual(await accept(update), edit);

    const { taskColor: _previousColor, ...uncolored } = edit.record as Note;
    const reset = { ...operation(uncolored), clearTaskColor: true } as const;
    const cleared = await accept(reset);
    assert.equal((cleared.record as Note).taskColor, undefined);
    assert.equal('clearTaskColor' in cleared.record, false);
    const invalid = await push({
      ...operation({ ...(cleared.record as Note), taskColor: '#466fb2' }),
      clearTaskColor: true,
    });
    assert.equal(invalid.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('check revisions carry the complete journal and reject lost or duplicate dates', () => {
  const store = new SyncStore(':memory:');
  try {
    for (const type of [
      userType,
      { ...userType, id: TYPE_CHECK, name: 'check', searchSymbol: '%' },
    ]) {
      assert.equal(store.push(operation(type, 'noteType')).status, 'accepted');
    }
    assert.equal(store.push(operation(user)).status, 'accepted');
    const scheduledAt = '2026-12-06T10:00:00.000Z';
    const input: Note = {
      ...user,
      id: 'check-backup',
      typeId: TYPE_CHECK,
      title: 'Backup',
      timestamp: '2026-12-07T10:00:00.000Z',
      check: {
        recurrence: 'daily',
        anchorAt: scheduledAt,
        timeZone: 'UTC',
        notificationsEnabled: false,
        results: [{ scheduledAt, markedAt: scheduledAt, outcome: 'success' }],
      },
    };
    const accepted = store.push(operation(input));
    assert.equal(accepted.status, 'accepted');
    if (accepted.status !== 'accepted') throw new Error('Expected acceptance');
    const record = accepted.change.record as Note;
    assert.deepEqual(record.check, input.check);
    assert.equal(
      store.push(
        operation({
          ...record,
          check: { ...record.check!, results: [] },
        }),
      ).status,
      'rejected',
    );
    assert.equal(
      store.push(
        operation({
          ...record,
          check: {
            ...record.check!,
            results: [...record.check!.results, ...record.check!.results],
          },
        }),
      ).status,
      'rejected',
    );
    const edit = store.push(operation({ ...record, title: 'Backup check' }));
    assert.equal(edit.status, 'accepted');
    assert.equal(
      store.push(operation({ ...record, title: 'Stale backup edit' })).status,
      'conflict',
    );
    const latest = store.pull('0').changes.at(-1);
    assert.ok(latest);
    assert.deepEqual((latest.record as Note).check, input.check);
  } finally {
    store.close();
  }
});

test('user merge can redirect authorship before deletion; invalid authors and early deletion are rejected', () => {
  const store = new SyncStore(':memory:');
  const push = (record: Note | NoteType, entity: ChangeOperation['entity'] = 'note') => {
    const result = store.push(operation(record, entity));
    assert.equal(result.status, 'accepted', JSON.stringify(result));
    if (result.status !== 'accepted') throw new Error('Expected acceptance');
    return result.change.record;
  };
  try {
    push(plain, 'noteType');
    push(userType, 'noteType');
    push(user);
    const source = push({
      ...user,
      id: 'duplicate-user',
      title: 'Duplicate',
      text: '[[duplicate-user]]',
    }) as Note;
    const target = push({ ...user, id: 'retained-user', title: 'Retained' }) as Note;
    const authored = push({ ...note, authorId: source.id }) as Note;
    const tombstone = { ...source, deletedAt: source.updatedAt };
    assert.equal(store.push(operation(tombstone)).status, 'rejected');
    for (const authorId of ['missing', authored.id])
      assert.equal(store.push(operation({ ...authored, authorId })).status, 'rejected');
    const redirected = push({ ...authored, authorId: target.id }) as Note;
    assert.equal(redirected.authorId, target.id);
    push(tombstone);
    assert.equal(store.push(operation({ ...redirected, authorId: source.id })).status, 'rejected');
    assert.equal(
      store.push(operation({ ...redirected, typeId: userType.id, title: 'Changed type' })).status,
      'rejected',
    );
  } finally {
    store.close();
  }
});

test('HTTP exchange persists revisions, receipts and ordered tombstones across server restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notes-server-'));
  const databasePath = join(directory, 'server.sqlite');
  let app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath,
  });
  const push = async (op: ChangeOperation): Promise<PushResult> => {
    const response = await app.inject({
      headers: { authorization },
      method: 'POST',
      url: '/sync/operations',
      payload: op,
    });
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
    app = createApp({
      apiToken,
      corsOrigins: ['https://localhost'],
      logFile: ':none:',
      databasePath,
    });
    assert.deepEqual(await push(create), accepted);
    assert.deepEqual(await push(deletion), deleted);
    const response = await app.inject({
      url: '/sync/changes?cursor=4',
      headers: { authorization },
    });
    assert.deepEqual(
      response.json().changes.map((c: { sequence: number }) => c.sequence),
      [5, 6],
    );
    assert.equal(response.json().changes.at(-1).record.deletedAt, '2026-12-06T11:00:00Z');
    assert.equal(response.json().cursor, '6');
    assert.equal(
      (await app.inject({ url: '/sync/changes?cursor=-1', headers: { authorization } })).statusCode,
      400,
    );
    assert.equal(
      (
        await app.inject({
          headers: { authorization },
          method: 'POST',
          url: '/sync/operations',
          payload: { record: {} },
        })
      ).statusCode,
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
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  const push = async (record: Note | NoteType, entity: ChangeOperation['entity'] = 'note') =>
    (
      await app.inject({
        headers: { authorization },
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
    const first = (
      await app.inject({ url: '/sync/changes?cursor=0', headers: { authorization } })
    ).json();
    assert.equal(first.changes.length, 100);
    assert.equal(first.hasMore, true);
    const next = (
      await app.inject({ url: `/sync/changes?cursor=${first.cursor}`, headers: { authorization } })
    ).json();
    assert.equal(next.changes.length, 7);
    assert.equal(next.hasMore, false);
    assert.ok(next.changes.every((c: { sequence: number }) => c.sequence > Number(first.cursor)));
  } finally {
    await app.close();
  }
});

test('server blocks deleting parents and atomically tombstones entire technical notes with the target', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  const push = async (
    record: Note | NoteType,
    entity: ChangeOperation['entity'] = 'note',
  ): Promise<PushResult> =>
    (
      await app.inject({
        headers: { authorization },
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
      await app.inject({
        headers: { authorization },
        method: 'POST',
        url: '/sync/operations',
        payload: deleting,
      })
    ).json() as PushResult;
    assert.equal(first.status, 'accepted');
    const duplicate = (
      await app.inject({
        headers: { authorization },
        method: 'POST',
        url: '/sync/operations',
        payload: deleting,
      })
    ).json();
    assert.deepEqual(duplicate, first);
    const changes = (
      await app.inject({ url: '/sync/changes?cursor=9', headers: { authorization } })
    ).json().changes as {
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

test('competing edits and deletion ignore device clocks; frozen conflict receipts survive later changes and restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notes-conflicts-'));
  const databasePath = join(directory, 'server.sqlite');
  let app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath,
  });
  const push = async (op: ChangeOperation): Promise<PushResult> =>
    (
      await app.inject({
        headers: { authorization },
        method: 'POST',
        url: '/sync/operations',
        payload: op,
      })
    ).json();
  const accept = async (op: ChangeOperation) => {
    const result = await push(op);
    assert.equal(result.status, 'accepted');
    if (result.status !== 'accepted') throw new Error('Expected acceptance');
    return result.change.record as Note;
  };
  try {
    for (const type of [plain, userType]) await accept(operation(type, 'noteType'));
    await accept(operation(user));
    const base = await accept(operation(note));
    const past = '2006-01-01T00:00:00Z',
      future = '2046-01-01T00:00:00Z';
    const winner = await accept(
      operation({ ...base, text: 'past clock wins by revision', updatedAt: past }),
    );
    const losingEdit = operation({
      ...base,
      text: 'future clock cannot overwrite',
      updatedAt: future,
    });
    const conflict = await push(losingEdit);
    assert.deepEqual(conflict, { status: 'conflict', current: winner });
    const losingDelete = operation({ ...base, deletedAt: future, updatedAt: future });
    assert.deepEqual(await push(losingDelete), { status: 'conflict', current: winner });
    const deleting = operation({ ...winner, deletedAt: past, updatedAt: past });
    const deleted = await accept(deleting);
    const editAgainstDelete = operation({
      ...winner,
      text: 'concurrent with deletion',
      updatedAt: future,
    });
    assert.deepEqual(await push(editAgainstDelete), { status: 'conflict', current: deleted });
    await app.close();
    app = createApp({
      apiToken,
      corsOrigins: ['https://localhost'],
      logFile: ':none:',
      databasePath,
    });
    assert.deepEqual(await push(losingEdit), conflict);
    assert.deepEqual(await push(losingDelete), { status: 'conflict', current: winner });
    assert.equal((await push(operation({ ...deleted, deletedAt: null }))).status, 'rejected');
    const changes = (
      await app.inject({ url: '/sync/changes?cursor=4', headers: { authorization } })
    ).json().changes;
    assert.equal(changes.length, 2);
    assert.equal(changes[0].record.updatedAt, past);
    assert.deepEqual(changes[1].record, deleted);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('failed server commit rolls back record, journal and receipt; exact request succeeds after restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notes-rollback-'));
  const databasePath = join(directory, 'server.sqlite');
  let app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath,
  });
  const db = new DatabaseSync(databasePath);
  const push = (op: ChangeOperation) =>
    app.inject({
      headers: { authorization },
      method: 'POST',
      url: '/sync/operations',
      payload: op,
    });
  try {
    for (const record of [plain, userType]) await push(operation(record, 'noteType'));
    await push(operation(user));
    db.exec(
      "CREATE TRIGGER fail_journal BEFORE INSERT ON changes BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;",
    );
    const request = operation(note);
    assert.equal((await push(request)).statusCode, 500);
    assert.equal(db.prepare("SELECT count(*) AS n FROM records WHERE id = 'note-a'").get()!.n, 0);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM receipts WHERE id = ?').get(request.operationId)!.n,
      0,
    );
    assert.equal(db.prepare('SELECT count(*) AS n FROM changes').get()!.n, 3);
    db.exec('DROP TRIGGER fail_journal');
    await app.close();
    app = createApp({
      apiToken,
      corsOrigins: ['https://localhost'],
      logFile: ':none:',
      databasePath,
    });
    const accepted = (await push(request)).json();
    assert.equal(accepted.status, 'accepted');
    assert.deepEqual((await push(request)).json(), accepted);
    assert.equal(db.prepare('SELECT count(*) AS n FROM changes').get()!.n, 4);
  } finally {
    db.close();
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('technical tombstone joins an identical target cascade without a second journal event', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  const push = async (op: ChangeOperation): Promise<PushResult> =>
    (
      await app.inject({
        headers: { authorization },
        method: 'POST',
        url: '/sync/operations',
        payload: op,
      })
    ).json();
  const accept = async (op: ChangeOperation) => {
    const result = await push(op);
    assert.equal(result.status, 'accepted');
    if (result.status !== 'accepted') throw new Error('Expected acceptance');
    return result.change.record as Note;
  };
  try {
    for (const type of [plain, userType, { ...plain, id: 'type-technical', name: 'technical' }])
      await accept(operation(type, 'noteType'));
    await accept(operation(user));
    const target = await accept(operation(note));
    const technical = await accept(
      operation({ ...note, id: 'history', typeId: 'type-technical', text: '[[note-a]]' }),
    );
    const deletion = { updatedAt: '2026-12-06T14:00:00Z', deletedAt: '2026-12-06T14:00:00Z' };
    await accept(operation({ ...target, ...deletion }));
    const cascade = (
      await app.inject({ url: '/sync/changes?cursor=6', headers: { authorization } })
    ).json().changes;
    assert.equal(cascade.length, 2);
    const joining = operation({ ...technical, ...deletion });
    const joined = await push(joining);
    assert.deepEqual(joined, { status: 'accepted', change: cascade[0] });
    assert.deepEqual(await push(joining), joined);
    assert.equal(
      (await app.inject({ url: '/sync/changes?cursor=8', headers: { authorization } })).json()
        .changes.length,
      0,
    );
    assert.equal(
      (await push(operation({ ...technical, ...deletion, text: 'other content' }))).status,
      'conflict',
    );
  } finally {
    await app.close();
  }
});

test('HTTP sync preserves note intervals and rejects invalid starts without writing', async () => {
  const app = createApp({ apiToken, corsOrigins: [], logFile: ':none:', databasePath: ':memory:' });
  const push = (record: Note | NoteType, entity: ChangeOperation['entity'] = 'note') =>
    app.inject({
      method: 'POST',
      url: '/sync/operations',
      headers: { authorization },
      payload: operation(record, entity),
    });
  try {
    for (const type of [plain, userType])
      assert.equal((await push(type, 'noteType')).json().status, 'accepted');
    assert.equal((await push(user)).json().status, 'accepted');
    const interval = { ...note, startedAt: '2026-12-06T09:30:00Z' };
    const result = (await push(interval)).json();
    assert.equal(result.status, 'accepted');
    assert.equal(result.change.record.startedAt, interval.startedAt);
    const current = result.change.record;
    for (const startedAt of ['invalid', '2026-12-06T11:00:00Z', null]) {
      const response = await push({ ...current, startedAt });
      assert.equal(response.statusCode, 400);
    }
    const pulled = await app.inject({
      method: 'GET',
      url: '/sync/changes?cursor=0',
      headers: { authorization },
    });
    assert.equal(pulled.json().changes.at(-1).record.startedAt, interval.startedAt);
  } finally {
    await app.close();
  }
});
