import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalNotes, TYPE_NOTE, TYPE_TASK } from '@my-notes/shared/local-notes';
import type { LocalStore, Note } from '@my-notes/shared/notes';
import { SyncClient, type SyncTransport } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  for (const loss of ['before acceptance', 'after acceptance'] as const) {
    test(`${kind}: loss ${loss}, edit in flight and reopen preserve exact request and newer local text`, async () => {
      const fixture = await syncFixture(kind);
      const { server } = fixture;
      let a = await fixture.open(0);
      const b = await fixture.open(1);
      const sync = (notes: LocalNotes, transport: SyncTransport = server) =>
        new SyncClient(notes.store, transport).run();
      try {
        await sync(a);
        await sync(b);
        const note = await a.saveNote({ typeId: TYPE_NOTE, text: 'original', textFormat: 'plain' });
        const fault: SyncTransport = {
          pull: (cursor) => server.pull(cursor),
          push: async (op) => {
            if (loss === 'after acceptance') await server.push(op);
            fixture.clocks[0] = '2006-01-01T00:00:00Z';
            await a.saveNote({ ...note, text: 'newer local with older clock' }, note.id);
            throw new Error('connection lost');
          },
        };
        await assert.rejects(sync(a, fault), /connection lost/);
        const before = await a.snapshot();
        const sending = await a.store.transaction((tx) =>
          tx.getMeta(`sending:${before.operations[0].operationId}`),
        );
        a = await fixture.open(0);
        assert.deepEqual(await a.snapshot(), before);
        await sync(a);
        const firstRetry = server.requests.findLast(
          (op) => op.operationId === before.operations[0].operationId,
        );
        assert.deepEqual(firstRetry, JSON.parse(sending!));
        assert.equal(server.changes.filter((c) => c.record.id === note.id).length, 2);
        assert.equal((await a.snapshot()).operations.length, 0);
        await sync(b);
        const received = (await b.snapshot()).notes.find((n) => n.id === note.id)!;
        assert.equal(received.text, 'newer local with older clock');
        assert.ok(received.updatedAt < received.createdAt);
      } finally {
        await fixture.close();
      }
    });
  }

  for (const scenario of ['edit/edit', 'delete/edit', 'edit/delete'] as const) {
    test(`${kind}: ${scenario} keeps local, submitted and every observed server variant after reopen`, async () => {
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
        if (scenario === 'delete/edit') await a.deleteNote(base.id);
        else await a.saveNote({ ...base, text: 'server winner with future clock' }, base.id);
        if (scenario === 'edit/delete') await b.deleteNote(base.id);
        else await b.saveNote({ ...base, text: 'local loser with past clock' }, base.id);
        const queued = (await b.snapshot()).operations;
        await sync(a);
        await assert.rejects(sync(b), /Конфликт/);
        const failed = await b.snapshot();
        assert.deepEqual(failed.operations, queued);
        assert.equal(failed.syncIssues.length, 1);
        const issue = failed.syncIssues[0];
        assert.equal(issue.pending, true);
        assert.equal(issue.local.deletedAt !== null, scenario === 'edit/delete');
        assert.equal(issue.result.status, 'conflict');
        if (issue.result.status !== 'conflict') throw new Error('Expected conflict');
        assert.equal(issue.result.current!.deletedAt !== null, scenario === 'delete/edit');
        assert.deepEqual(issue.operation.record, queued[0].record);
        b = await fixture.open(1);
        assert.deepEqual(await b.snapshot(), failed);
        await assert.rejects(sync(b), /Конфликт/);
        assert.deepEqual((await b.snapshot()).syncIssues, failed.syncIssues);
        if (scenario !== 'delete/edit') {
          const current = (await a.snapshot()).notes.find((n) => n.id === base.id)!;
          await a.saveNote({ ...current, text: 'later server variant' }, base.id);
          await sync(a);
          await assert.rejects(sync(b), /Конфликт/);
          const latest = await b.snapshot();
          assert.equal(latest.syncIssues.length, 2);
          assert.deepEqual(latest.syncIssues[0], failed.syncIssues[0]);
          const result = latest.syncIssues[1].result;
          assert.equal(
            result.status === 'conflict' && (result.current as Note).text,
            'later server variant',
          );
          const observed = await b.store.transaction((tx) => tx.getMeta(`problem:note:${base.id}`));
          assert.equal(JSON.parse(observed!).current.text, 'later server variant');
          const beforeReopen = await b.snapshot();
          b = await fixture.open(1);
          assert.deepEqual(await b.snapshot(), beforeReopen);
        }
      } finally {
        await fixture.close();
      }
    });
  }

  test(`${kind}: refused deletion and archive write failure retain queue, then retry stores one issue`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      const note = await a.saveNote({ typeId: TYPE_NOTE, text: 'local', textFormat: 'plain' });
      await sync(a);
      await a.deleteNote(note.id);
      const before = await a.snapshot();
      const refusing: SyncTransport = {
        pull: (c) => server.pull(c),
        push: async () => ({ status: 'rejected', message: 'Новая входящая ссылка на сервере.' }),
      };
      const failing: LocalStore = {
        kind: a.store.kind,
        close: () => a.store.close(),
        transaction: (work) =>
          a.store.transaction((tx) =>
            work({
              ...tx,
              putMeta: async (id, value) => {
                if (id === 'syncIssues') throw new Error('disk full');
                await tx.putMeta(id, value);
              },
            }),
          ),
      };
      await assert.rejects(new SyncClient(failing, refusing).run(), /disk full/);
      assert.deepEqual(await a.snapshot(), before);
      await assert.rejects(new SyncClient(a.store, refusing).run(), /Новая входящая/);
      const saved = await a.snapshot();
      assert.equal(saved.syncIssues.length, 1);
      assert.ok(saved.syncIssues[0].local.deletedAt);
      assert.deepEqual(saved.operations, before.operations);
      const reopened = await fixture.open(0);
      assert.deepEqual(await reopened.snapshot(), saved);
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: conflicting target deletion stops before deleting any technical history`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0),
      b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const task = await a.saveNote({
        typeId: TYPE_TASK,
        title: 'Deletion race',
        text: 'base',
        textFormat: 'plain',
      });
      await a.saveNote({ ...task, text: 'with history' }, task.id);
      await sync(a);
      await sync(b);
      const current = (await a.snapshot()).notes.find((n) => n.id === task.id)!;
      const history = (await b.snapshot()).notes.filter((n) => n.text.includes(`[[${task.id}]]`));
      assert.ok(history.length);
      await b.deleteNote(task.id);
      const queued = (await b.snapshot()).operations;
      assert.equal(queued[0].entityId, task.id);
      await a.saveNote({ ...current, text: 'concurrent edit' }, task.id);
      await sync(a);
      const requestCount = server.requests.length;
      await assert.rejects(sync(b), /Конфликт/);
      assert.equal(server.requests.length, requestCount + 1);
      assert.equal(server.requests.at(-1)!.entityId, task.id);
      for (const note of history)
        assert.equal(
          server.changes.findLast((c) => c.record.id === note.id)!.record.deletedAt,
          null,
        );
      assert.deepEqual((await b.snapshot()).operations, queued);
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: concurrent type edits retain both versions`, async () => {
    const fixture = await syncFixture(kind);
    const { server } = fixture;
    const a = await fixture.open(0),
      b = await fixture.open(1);
    const sync = (notes: LocalNotes) => new SyncClient(notes.store, server).run();
    try {
      await sync(a);
      await sync(b);
      const type = (await a.snapshot()).types.find((t) => t.id === TYPE_NOTE)!;
      await a.saveType({ ...type, color: '#123456' }, type.id);
      await b.saveType({ ...type, color: '#654321' }, type.id);
      await sync(a);
      await assert.rejects(sync(b), /Конфликт/);
      const [issue] = (await b.snapshot()).syncIssues;
      assert.equal(issue.operation.entity, 'noteType');
      assert.equal('color' in issue.local && issue.local.color, '#654321');
      assert.equal(
        issue.result.status === 'conflict' &&
          issue.result.current &&
          'color' in issue.result.current &&
          issue.result.current.color,
        '#123456',
      );
    } finally {
      await fixture.close();
    }
  });
}
