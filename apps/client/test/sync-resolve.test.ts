import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalNotes, TYPE_NOTE, TYPE_TASK, TYPE_TECHNICAL } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { resolveSyncConflict, SyncClient, type SyncTransport } from '@my-notes/shared/sync';
import { ServerModel, syncFixture } from './sync-fixture.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  test(`${kind}: resolving one deletion preserves another deletion made at the same timestamp`, async () => {
    const fixture = await syncFixture(kind);
    const a = await fixture.open(0);
    const b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, fixture.server).run();
    try {
      await sync(a);
      await sync(b);
      const tasks: Note[] = [];
      for (const title of ['Первое удаление', 'Второе удаление']) {
        const task = await a.saveNote({
          typeId: TYPE_TASK,
          title,
          text: 'base',
          textFormat: 'plain',
        });
        await a.saveNote({ ...task, text: 'history' }, task.id);
        tasks.push(task);
      }
      await sync(a);
      await sync(b);
      const secondHistory = (await b.snapshot()).notes.filter(
        (note) => note.typeId === TYPE_TECHNICAL && note.text.includes(`[[${tasks[1].id}]]`),
      );
      for (const task of tasks) await b.deleteNote(task.id);
      const current = (await a.snapshot()).notes.find((note) => note.id === tasks[0].id)!;
      await a.saveNote({ ...current, text: 'remote edit' }, current.id);
      await sync(a);
      await assert.rejects(sync(b), /Конфликт/);
      const issue = (await b.snapshot()).syncIssues.find((item) => item.pending)!;
      await resolveSyncConflict(b.store, issue.id, 'server');
      const resolved = await b.snapshot();
      assert.ok(resolved.operations.some((op) => op.entityId === tasks[1].id));
      for (const technical of secondHistory) {
        assert.ok(resolved.operations.some((op) => op.entityId === technical.id));
        assert.ok(!resolved.notes.some((note) => note.id === technical.id));
      }
      await sync(b);
      assert.equal((await b.snapshot()).operations.length, 0);
    } finally {
      await fixture.close();
    }
  });

  for (const editBeforeDelete of [false, true]) {
    test(`${kind}: prefer server preserves authoritative history after ${editBeforeDelete ? 'an edit and deletion' : 'concurrent deletions'} and restart`, async () => {
      const fixture = await syncFixture(kind);
      const { server } = fixture;
      const a = await fixture.open(0);
      let b = await fixture.open(1);
      const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
      try {
        await sync(a);
        await sync(b);
        const task = await a.saveNote({
          typeId: TYPE_TASK,
          title: 'История конфликта',
          text: 'base',
          textFormat: 'plain',
        });
        await a.saveNote({ ...task, text: 'with history' }, task.id);
        await sync(a);
        await sync(b);
        const local = (await b.snapshot()).notes.find((note) => note.id === task.id)!;
        if (editBeforeDelete) await b.saveNote({ ...local, text: 'discarded edit' }, task.id);
        await b.deleteNote(task.id);
        if (editBeforeDelete) {
          const remote = (await a.snapshot()).notes.find((note) => note.id === task.id)!;
          await a.saveNote({ ...remote, text: 'server edit' }, task.id);
        } else await a.deleteNote(task.id);
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
        const conflicted = await b.snapshot();
        const issue = conflicted.syncIssues.find(
          (item) => item.pending && item.operation.entityId === task.id,
        )!;
        b = await fixture.open(1);
        assert.deepEqual(await b.snapshot(), conflicted);
        await resolveSyncConflict(b.store, issue.id, 'server');
        const resolved = await b.snapshot();
        b = await fixture.open(1);
        assert.deepEqual(await b.snapshot(), resolved);
        await sync(b);
        const after = await b.snapshot();
        const authoritative = new Map(
          server.changes
            .filter((change) => change.entity === 'note')
            .map((change) => [change.record.id, change.record as Note]),
        );
        const expectedHistory = [...authoritative.values()]
          .filter((note) => note.typeId === TYPE_TECHNICAL && !note.deletedAt)
          .sort((x, y) => x.id.localeCompare(y.id));
        assert.deepEqual(
          after.notes
            .filter((note) => note.typeId === TYPE_TECHNICAL)
            .sort((x, y) => x.id.localeCompare(y.id)),
          expectedHistory,
        );
        assert.equal(after.operations.length, 0);
        assert.equal(
          after.notes.some((note) => note.id === task.id),
          editBeforeDelete,
        );
        for (const note of authoritative.values()) {
          if (note.typeId !== TYPE_TECHNICAL) continue;
          assert.ok(
            !(await b.store.transaction((tx) => tx.getMeta(`cascadeBase:note:${note.id}`))),
          );
        }
      } finally {
        await fixture.close();
      }
    });
  }

  test(`${kind}: prefer local rebases queued edits onto the latest server revision after reopen`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    let b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const created = await a.saveNote({ typeId: TYPE_NOTE, text: 'base', textFormat: 'plain' });
      await sync(a);
      await sync(b);
      const base = (await b.snapshot()).notes.find((n) => n.id === created.id)!;
      await b.saveNote({ ...base, text: 'local-1' }, base.id);
      await b.saveNote({ ...base, text: 'local-2' }, base.id);
      for (const text of ['server-1', 'server-2']) {
        const current = (await a.snapshot()).notes.find((n) => n.id === base.id)!;
        await a.saveNote({ ...current, text }, base.id);
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
      }
      const conflicted = await b.snapshot();
      assert.equal(conflicted.syncIssues.length, 2);
      assert.ok(conflicted.syncIssues.every((issue) => issue.pending));

      b = await fixture.open(1);
      await resolveSyncConflict(b.store, conflicted.syncIssues[0].id, 'local');
      const rebased = await b.snapshot();
      const latestServer = server.changes.findLast((c) => c.record.id === base.id)!.record as Note;
      const local = rebased.notes.find((n) => n.id === base.id)!;
      assert.equal(local.text, 'local-2');
      assert.equal(local.revisionId, latestServer.revisionId);
      assert.equal(local.createdAt, latestServer.createdAt);
      assert.equal(rebased.operations.length, 2);
      assert.equal(
        await b.store.transaction((tx) =>
          tx.getMeta(`sending:${conflicted.syncIssues[0].operation.operationId}`),
        ),
        '',
      );

      await sync(b);
      const synced = await b.snapshot();
      assert.equal(synced.operations.length, 0);
      assert.ok(synced.syncIssues.every((issue) => !issue.pending));
      await sync(a);
      assert.equal((await a.snapshot()).notes.find((n) => n.id === base.id)!.text, 'local-2');
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: prefer server uses the newest pulled revision even from an older issue card`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    let b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const task = await a.saveNote({
        typeId: TYPE_TASK,
        title: 'Server wins',
        text: 'base',
        textFormat: 'plain',
      });
      await sync(a);
      await sync(b);
      await b.saveNote({ ...task, text: 'local-1 [[note-demo]]' }, task.id);
      await b.saveNote({ ...task, text: 'local-2 [[note-demo]]' }, task.id);
      for (const text of ['server-1', 'server-2 [[user-demo]]']) {
        const current = (await a.snapshot()).notes.find((n) => n.id === task.id)!;
        await a.saveNote({ ...current, text }, task.id);
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
      }
      const conflicted = await b.snapshot();
      assert.equal(conflicted.syncIssues.length, 2);

      await resolveSyncConflict(b.store, conflicted.syncIssues[0].id, 'server');
      const resolved = await b.snapshot();
      const latestServer = server.changes.findLast((c) => c.record.id === task.id)!.record as Note;
      assert.deepEqual(
        resolved.notes.find((n) => n.id === task.id),
        latestServer,
      );
      assert.deepEqual(
        resolved.references.filter((r) => r.sourceId === task.id),
        [{ sourceId: task.id, targetId: 'user-demo' }],
      );
      assert.equal(resolved.operations.length, 0);
      for (const prefix of ['problem', 'chain'])
        assert.equal(
          await b.store.transaction((tx) => tx.getMeta(`${prefix}:note:${task.id}`)),
          '',
        );

      b = await fixture.open(1);
      await sync(b);
      assert.ok((await b.snapshot()).syncIssues.every((issue) => !issue.pending));
      const current = (await a.snapshot()).notes.find((n) => n.id === task.id)!;
      await a.saveNote({ ...current, text: 'server-3' }, task.id);
      await sync(a);
      await sync(b);
      assert.equal((await b.snapshot()).notes.find((n) => n.id === task.id)!.text, 'server-3');
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: prefer server on conflicting local deletion keeps cascaded technical history`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const task = await a.saveNote({
        typeId: TYPE_TASK,
        title: 'Keep history',
        text: 'base',
        textFormat: 'plain',
      });
      await a.saveNote({ ...task, text: 'with history' }, task.id);
      await sync(a);
      await sync(b);
      const history = (await b.snapshot()).notes.filter((n) => n.text.includes(`[[${task.id}]]`));
      assert.ok(history.length > 0);
      await b.deleteNote(task.id);
      const current = (await a.snapshot()).notes.find((n) => n.id === task.id)!;
      await a.saveNote({ ...current, text: 'server edit' }, task.id);
      await sync(a);
      await assert.rejects(sync(b), /Конфликт/);

      const [issue] = (await b.snapshot()).syncIssues;
      await resolveSyncConflict(b.store, issue.id, 'server');
      const resolved = await b.snapshot();
      assert.equal(resolved.operations.length, 0);
      assert.equal(resolved.notes.find((n) => n.id === task.id)!.text, 'server edit');
      for (const note of history)
        assert.deepEqual(
          resolved.notes.find((n) => n.id === note.id),
          note,
        );

      await sync(b);
      await sync(a);
      const syncedA = await a.snapshot();
      assert.equal(syncedA.notes.find((n) => n.id === task.id)!.text, 'server edit');
      for (const note of history) assert.ok(syncedA.notes.some((n) => n.id === note.id));
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: prefer local on conflicting local deletion removes note and history on sync`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const task = await a.saveNote({
        typeId: TYPE_TASK,
        title: 'Local delete wins',
        text: 'base',
        textFormat: 'plain',
      });
      await a.saveNote({ ...task, text: 'with history' }, task.id);
      await sync(a);
      await sync(b);
      const history = (await b.snapshot()).notes.filter((n) => n.text.includes(`[[${task.id}]]`));
      await b.deleteNote(task.id);
      const current = (await a.snapshot()).notes.find((n) => n.id === task.id)!;
      await a.saveNote({ ...current, text: 'server edit' }, task.id);
      await sync(a);
      await assert.rejects(sync(b), /Конфликт/);

      const [issue] = (await b.snapshot()).syncIssues;
      await resolveSyncConflict(b.store, issue.id, 'local');
      assert.ok((await b.snapshot()).notes.every((n) => n.id !== task.id));
      await sync(b);
      await sync(a);
      const syncedA = await a.snapshot();
      assert.ok(syncedA.notes.every((n) => n.id !== task.id));
      for (const note of history) assert.ok(syncedA.notes.every((n) => n.id !== note.id));
      assert.ok(server.changes.some((c) => c.record.id === task.id && c.record.deletedAt));
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: remote deletion — prefer server applies tombstone, prefer local is rejected safely`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const first = await a.saveNote({ typeId: TYPE_NOTE, text: 'first', textFormat: 'plain' });
      const second = await a.saveNote({ typeId: TYPE_NOTE, text: 'second', textFormat: 'plain' });
      await sync(a);
      await sync(b);

      for (const [note, resolution] of [
        [first, 'server'],
        [second, 'local'],
      ] as const) {
        const base = (await b.snapshot()).notes.find((n) => n.id === note.id)!;
        await b.saveNote({ ...base, text: `${note.text} local edit` }, note.id);
        await a.deleteNote(note.id);
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
        const issue = (await b.snapshot()).syncIssues.find(
          (item) => item.operation.entityId === note.id && item.pending,
        )!;
        await resolveSyncConflict(b.store, issue.id, resolution);
        if (resolution === 'server') {
          assert.ok((await b.snapshot()).notes.every((n) => n.id !== note.id));
          assert.equal((await b.snapshot()).operations.length, 0);
          await sync(b);
        } else {
          // ServerModel skips validation; the real SyncStore forbids resurrection.
          const tombstoneGuard: SyncTransport = {
            pull: (cursor) => server.pull(cursor),
            push: (op) => {
              const current = server.changes.findLast(
                (c) => c.entity === op.entity && c.record.id === op.entityId,
              )?.record;
              if (
                current?.deletedAt &&
                !op.record.deletedAt &&
                current.revisionId === op.baseRevisionId
              )
                return Promise.resolve({
                  status: 'rejected',
                  message: 'Удалённую запись нельзя изменять или восстанавливать.',
                });
              return server.push(op);
            },
          };
          await assert.rejects(
            new SyncClient(b.store, tombstoneGuard).run(),
            /Удалённую запись нельзя изменять/,
          );
          const saved = await b.snapshot();
          assert.equal(saved.operations.length, 1);
          const rejected = saved.syncIssues.find(
            (item) => item.pending && item.result.status === 'rejected',
          )!;
          assert.equal(rejected.conflicted, true);
          await resolveSyncConflict(b.store, rejected.id, 'server');
          await sync(b);
          const after = await b.snapshot();
          assert.equal(after.operations.length, 0);
          assert.ok(after.notes.every((n) => n.id !== note.id));
        }
      }
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: noteType conflicts resolve both ways and resolved issues cannot be replayed`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      for (const [serverColor, localColor, resolution] of [
        ['#111111', '#222222', 'local'],
        ['#333333', '#444444', 'server'],
      ] as const) {
        const typeA = (await a.snapshot()).types.find((t) => t.id === TYPE_NOTE)!;
        const typeB = (await b.snapshot()).types.find((t) => t.id === TYPE_NOTE)!;
        await a.saveType({ ...typeA, color: serverColor }, typeA.id);
        await b.saveType({ ...typeB, color: localColor }, typeB.id);
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
        const issue = (await b.snapshot()).syncIssues.findLast((item) => item.pending)!;
        assert.equal(issue.operation.entity, 'noteType');
        await resolveSyncConflict(b.store, issue.id, resolution);
        await sync(b);
        await sync(a);
        const expected = resolution === 'local' ? localColor : serverColor;
        assert.equal((await a.snapshot()).types.find((t) => t.id === TYPE_NOTE)!.color, expected);
        await assert.rejects(resolveSyncConflict(b.store, issue.id, resolution), /уже разрешён/);
      }
      await assert.rejects(resolveSyncConflict(b.store, 'missing', 'local'), /Конфликт не найден/);
      assert.equal((await b.snapshot()).operations.length, 0);
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: missing server record refuses server choice and accepts local copy as new`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const sync = (notes: LocalNotes, transport: SyncTransport = server) =>
      new SyncClient(notes.store, transport).run();
    try {
      await sync(a);
      const note = (await a.snapshot()).notes.find((n) => n.id === 'note-demo')!;
      await a.saveNote({ ...note, text: 'orphan local edit' }, note.id);
      const missingOnServer: SyncTransport = {
        pull: (cursor) => server.pull(cursor),
        push: async () => ({ status: 'conflict', current: null }),
      };
      await assert.rejects(sync(a, missingOnServer), /Конфликт/);
      const [issue] = (await a.snapshot()).syncIssues;
      const before = await a.snapshot();
      await assert.rejects(
        resolveSyncConflict(a.store, issue.id, 'server'),
        /На сервере нет этой записи/,
      );
      assert.deepEqual(await a.snapshot(), before);

      await resolveSyncConflict(a.store, issue.id, 'local');
      const emptyServer = new ServerModel();
      await sync(a, emptyServer);
      const synced = await a.snapshot();
      assert.equal(synced.operations.length, 0);
      assert.equal(
        synced.notes.find((n) => n.id === note.id)!.revisionId,
        emptyServer.changes.findLast((c) => c.record.id === note.id)!.record.revisionId,
      );
    } finally {
      await fixture.close();
    }
  });
}
