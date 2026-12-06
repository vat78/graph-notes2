import { Dexie, type Table } from 'dexie';
import { noteReferences } from '@my-notes/shared/references';
import type {
  ChangeOperation,
  LocalMeta,
  LocalStore,
  LocalTransaction,
  Note,
  NoteType,
  NoteReference,
} from '@my-notes/shared/notes';

export class IndexedDbStore implements LocalStore {
  readonly kind = 'IndexedDB' as const;
  readonly db: Dexie;
  constructor(name = 'my-notes-prototype') {
    this.db = new Dexie(name);
    this.db.version(1).stores({
      notes: 'id, typeId, parentId, title, timestamp',
      noteTypes: 'id, name',
      operations: 'operationId, &sequence, entityId',
      meta: 'id',
    });
    this.db
      .version(2)
      .stores({ references: '[sourceId+targetId], sourceId, targetId' })
      .upgrade(async (tx) => {
        const notes = await tx.table<Note>('notes').toArray();
        await tx.table('references').bulkPut(notes.flatMap(noteReferences));
      });
  }
  transaction<T>(work: (tx: LocalTransaction) => Promise<T>): Promise<T> {
    const notes: Table<Note> = this.db.table('notes');
    const references: Table<NoteReference> = this.db.table('references');
    const types: Table<NoteType> = this.db.table('noteTypes');
    const operations: Table<ChangeOperation> = this.db.table('operations');
    const meta: Table<LocalMeta> = this.db.table('meta');
    // Dexie needs an async callback to track native awaits in the shared service.
    return this.db.transaction(
      'rw',
      this.db.tables,
      async () =>
        await work({
          getNote: (id) => notes.get(id),
          listNotes: () => notes.toArray(),
          putNote: async (note) => {
            await notes.put(note);
            await references.where('sourceId').equals(note.id).delete();
            await references.bulkPut(noteReferences(note));
          },
          listReferences: () => references.toArray(),
          getType: (id) => types.get(id),
          listTypes: () => types.toArray(),
          putType: async (type) => {
            await types.put(type);
          },
          listOperations: () => operations.orderBy('sequence').toArray(),
          addOperation: async (operation) => {
            await operations.add(operation);
          },
          deleteOperation: async (id) => {
            await operations.delete(id);
          },
          getMeta: async (id) => (await meta.get(id))?.value,
          putMeta: async (id, value) => {
            await meta.put({ id, value });
          },
        }),
    );
  }
  async close() {
    this.db.close();
  }
}
