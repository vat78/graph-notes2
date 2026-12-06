import { Capacitor } from '@capacitor/core';
import { LocalNotes } from '@my-notes/shared/local-notes';
import { IndexedDbStore } from './indexeddb';
import { SqliteStore } from './sqlite';

export async function openLocalNotes() {
  let store;
  if (Capacitor.getPlatform() === 'android') {
    const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    // A WebView reload creates a new JS connection map while native connections
    // survive. Let the plugin close stale connections before opening this one.
    await sqlite.checkConnectionsConsistency();
    const db = await sqlite.createConnection(
      'my_notes_prototype',
      false,
      'no-encryption',
      1,
      false,
    );
    await db.open();
    store = await SqliteStore.open({
      execute: async (sql) => {
        await db.execute(sql, false);
      },
      run: async (sql, values) => {
        await db.run(sql, values, false);
      },
      query: async (sql, values) => (await db.query(sql, values)).values ?? [],
      begin: async () => {
        await db.beginTransaction();
      },
      commit: async () => {
        await db.commitTransaction();
      },
      rollback: async () => {
        await db.rollbackTransaction();
      },
      close: async () => {
        await sqlite.closeConnection('my_notes_prototype', false);
      },
    });
  } else {
    store = new IndexedDbStore();
  }
  const notes = new LocalNotes(store);
  try {
    await notes.initialize();
    return notes;
  } catch (error) {
    await store.close();
    throw error;
  }
}
