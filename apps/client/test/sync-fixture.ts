import 'fake-indexeddb/auto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalNotes } from '@my-notes/shared/local-notes';
import type { LocalStore, ChangeOperation } from '@my-notes/shared/notes';
import type { PushResult, ServerChange, SyncTransport } from '@my-notes/shared/sync';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';
import { SqliteStore } from '../src/storage/sqlite.ts';
// Protocol model for adapter tests; the real HTTP/SQLite server is tested in apps/server.
export class ServerModel implements SyncTransport {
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

export async function syncFixture(kind: 'IndexedDB' | 'SQLite') {
  const directory = await mkdtemp(join(tmpdir(), 'notes-failures-'));
  const stores: LocalStore[] = [];
  const names = [0, 1].map((i) => `${directory}-${i}`);
  const clocks = ['2036-12-06T12:00:00Z', '2016-12-06T12:00:00Z'];
  async function open(index: number) {
    if (stores[index]) await stores[index].close();
    if (kind === 'IndexedDB') stores[index] = new IndexedDbStore(names[index]);
    else {
      const db = new DatabaseSync(join(directory, `${index}.sqlite`));
      stores[index] = await SqliteStore.open({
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
    const notes = new LocalNotes(stores[index], undefined, () => new Date(clocks[index]));
    await notes.initialize();
    return notes;
  }
  return {
    open,
    clocks,
    server: new ServerModel(),
    close: async () => {
      for (const store of stores) await store.close();
      if (kind === 'IndexedDB')
        for (const name of names) await new IndexedDbStore(name).db.delete();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
