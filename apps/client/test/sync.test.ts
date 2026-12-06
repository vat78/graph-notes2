import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalNotes, TYPE_NOTE, TYPE_TASK } from '@my-notes/shared/local-notes';
import {
  SyncClient,
  type PushResult,
  type ServerChange,
  type SyncTransport,
} from '@my-notes/shared/sync';
import type { LocalStore, ChangeOperation } from '@my-notes/shared/notes';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';
import { SqliteStore } from '../src/storage/sqlite.ts';

// Protocol model for adapter tests; the real HTTP/SQLite server is tested in apps/server.
class ServerModel implements SyncTransport {
  changes: ServerChange[] = [];
  receipts = new Map<string, PushResult>();
  requests: ChangeOperation[] = [];
  async push(op: ChangeOperation): Promise<PushResult> {
    this.requests.push(structuredClone(op));
    const receipt = this.receipts.get(op.operationId);
    if (receipt) return structuredClone(receipt);
    const current = this.changes.findLast(
      (c) => c.entity === op.entity && c.record.id === op.entityId,
    );
    const result: PushResult =
      (current?.record.revisionId ?? null) !== op.baseRevisionId
        ? { status: 'conflict', current: current?.record ?? null }
        : {
            status: 'accepted',
            change: {
              sequence: this.changes.length + 1,
              entity: op.entity,
              record: { ...op.record, revisionId: `rev-${this.changes.length + 1}` },
            },
          };
    if (result.status === 'accepted') this.changes.push(result.change);
    this.receipts.set(op.operationId, result);
    return structuredClone(result);
  }
  async pull(cursor: string) {
    const changes = this.changes.filter((c) => c.sequence > Number(cursor)).slice(0, 3);
    return structuredClone({
      changes,
      cursor: String(changes.at(-1)?.sequence ?? cursor),
      hasMore: this.changes.length > Number(changes.at(-1)?.sequence ?? cursor),
    });
  }
}
for (const kind of ['IndexedDB', 'SQLite'] as const) {
  test(`${kind}: two clients exchange offline edits, deletions, cursors and stable retries after reopening`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'notes-sync-'));
    const stores: LocalStore[] = [];
    const names = ['a', 'b'].map((id) => `${directory}-${id}`);
    async function open(index: number) {
      let store: LocalStore;
      if (kind === 'IndexedDB') store = new IndexedDbStore(names[index]);
      else {
        const db = new DatabaseSync(join(directory, `${index}.sqlite`));
        store = await SqliteStore.open({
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
      stores[index] = store;
      const notes = new LocalNotes(store);
      await notes.initialize();
      return notes;
    }
    const server = new ServerModel();
    const sync = (notes: LocalNotes, transport: SyncTransport = server) =>
      new SyncClient(notes.store, transport).run();
    try {
      let a = await open(0);
      const b = await open(1);
      const seed = (await b.snapshot()).notes.find((n) => n.id === 'note-demo')!;
      await b.saveNote({ ...seed, text: 'seed edited offline' }, seed.id);
      await sync(a);
      await sync(b);
      await sync(a);
      assert.equal(
        (await a.snapshot()).notes.find((n) => n.id === seed.id)?.text,
        'seed edited offline',
      );
      assert.equal((await b.snapshot()).operations.length, 0);
      const note = await a.saveNote({
        typeId: TYPE_NOTE,
        text: 'created offline',
        textFormat: 'plain',
      });
      await a.saveNote({ ...note, text: 'edited offline twice' }, note.id);
      await a.saveNote({ ...note, text: 'latest offline' }, note.id);
      await sync(a);
      const beforePage = await b.snapshot();
      let writes = 0;
      const failingStore: LocalStore = {
        kind: b.store.kind,
        close: () => b.store.close(),
        transaction: (work) =>
          b.store.transaction((tx) =>
            work({
              ...tx,
              putNote: async (incoming) => {
                if (incoming.id === note.id && ++writes === 2) throw new Error('page write failed');
                await tx.putNote(incoming);
              },
            }),
          ),
      };
      await assert.rejects(new SyncClient(failingStore, server).run(), /page write failed/);
      assert.deepEqual(await b.snapshot(), beforePage);
      await sync(b);
      assert.equal(
        (await b.snapshot()).notes.find((n) => n.id === note.id)?.text,
        'latest offline',
      );
      assert.equal((await a.snapshot()).operations.length, 0);
      const count = server.changes.length;
      await sync(a);
      await sync(b);
      assert.equal(server.changes.length, count);
      // Editing a referenceable record creates technical history; deleting it tombstones that history too.
      const task = await a.saveNote({
        typeId: TYPE_TASK,
        title: 'Delete me',
        text: '',
        textFormat: 'plain',
      });
      await a.saveNote({ ...task, title: 'Delete me edited' }, task.id);
      await sync(a);
      await sync(b);
      await a.deleteNote(task.id);
      await sync(a);
      await sync(b);
      assert.equal(
        (await b.snapshot()).notes.some(
          (n) => n.id === task.id || n.text.includes(`[[${task.id}]]`),
        ),
        false,
      );
      assert.ok(server.changes.some((c) => c.record.id === task.id && c.record.deletedAt));
      // Server accepts, response is lost, and the app is restarted before retrying.
      const pending = await a.saveNote({
        typeId: TYPE_NOTE,
        text: 'survive restart',
        textFormat: 'plain',
      });
      const loss: SyncTransport = {
        pull: (c) => server.pull(c),
        push: async (op) => {
          await server.push(op);
          throw new Error('response lost');
        },
      };
      await assert.rejects(sync(a, loss), /response lost/);
      const sent = server.requests.at(-1)!;
      await sync(b);
      const received = (await b.snapshot()).notes.find((n) => n.id === pending.id)!;
      await b.saveNote({ ...received, text: 'newer server after lost response' }, received.id);
      await sync(b);
      const before = await a.snapshot();
      await a.store.close();
      a = await open(0);
      assert.equal((await a.snapshot()).deviceId, before.deviceId);
      assert.equal((await a.snapshot()).cursor, before.cursor);
      assert.deepEqual((await a.snapshot()).operations, before.operations);
      await sync(a);
      assert.deepEqual(server.requests.at(-1), sent);
      assert.equal(server.changes.filter((c) => c.record.id === pending.id).length, 2);
      assert.equal((await a.snapshot()).operations.length, 0);
      assert.equal(
        (await a.snapshot()).notes.find((n) => n.id === pending.id)?.text,
        'newer server after lost response',
      );
      // A newer local edit made during sending must survive the acknowledgment.
      const changing = await a.saveNote({
        typeId: TYPE_NOTE,
        text: 'sending',
        textFormat: 'plain',
      });
      let edited = false;
      const duringSend: SyncTransport = {
        pull: (c) => server.pull(c),
        push: async (op) => {
          const result = await server.push(op);
          if (!edited) {
            edited = true;
            await a.saveNote({ ...changing, text: 'newer local' }, changing.id);
          }
          return result;
        },
      };
      await sync(a, duringSend);
      assert.equal(
        (await a.snapshot()).notes.find((n) => n.id === changing.id)?.text,
        'newer local',
      );
      assert.equal((await a.snapshot()).operations.length, 1);
      await sync(a);
      await sync(b);
      assert.equal(
        (await b.snapshot()).notes.find((n) => n.id === changing.id)?.text,
        'newer local',
      );
      // Competing revisions stay separate and the rejected queue entry is retained.
      const current = (await a.snapshot()).notes.find((n) => n.id === note.id)!;
      await a.saveNote({ ...current, text: 'client a' }, current.id);
      await b.saveNote({ ...current, text: 'client b' }, current.id);
      await sync(a);
      await assert.rejects(sync(b), /Конфликт/);
      const conflict = await b.snapshot();
      assert.equal(conflict.notes.find((n) => n.id === note.id)?.text, 'client b');
      assert.equal(conflict.operations.length, 1);
      const saved = await b.store.transaction((tx) => tx.getMeta(`problem:note:${note.id}`));
      assert.equal(JSON.parse(saved!).current.text, 'client a');
    } finally {
      for (const store of stores) await store.close();
      if (kind === 'IndexedDB')
        for (const name of names) await new IndexedDbStore(name).db.delete();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
