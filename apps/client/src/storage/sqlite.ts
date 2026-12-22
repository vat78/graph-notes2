import type {
  ChangeOperation,
  LocalStore,
  LocalTransaction,
  Note,
  NoteType,
} from '@my-notes/shared/notes';
import { noteReferences } from '@my-notes/shared/references';

export interface SqlDriver {
  execute(sql: string): Promise<void>;
  run(sql: string, values: (string | number | null)[]): Promise<void>;
  query(sql: string, values?: (string | number | null)[]): Promise<Record<string, unknown>[]>;
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): Promise<void>;
}
const service =
  'id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedById TEXT NOT NULL, deviceId TEXT NOT NULL, revisionId TEXT, deletedAt TEXT';
const schema = `
CREATE TABLE IF NOT EXISTS noteTypes (${service}, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL, referenceable INTEGER NOT NULL, hierarchical INTEGER NOT NULL, searchSymbol TEXT NOT NULL, fields TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (${service}, typeId TEXT NOT NULL, timestamp TEXT NOT NULL, authorId TEXT NOT NULL, text TEXT NOT NULL, textFormat TEXT NOT NULL, title TEXT, parentId TEXT, fieldValues TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS notes_type ON notes(typeId);
CREATE INDEX IF NOT EXISTS notes_parent ON notes(parentId);
CREATE INDEX IF NOT EXISTS notes_title ON notes(title);
CREATE TABLE IF NOT EXISTS operations (operationId TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, entity TEXT NOT NULL, entityId TEXT NOT NULL, baseRevisionId TEXT, record TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (id TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS noteReferences (sourceId TEXT NOT NULL, targetId TEXT NOT NULL, PRIMARY KEY(sourceId, targetId));
CREATE INDEX IF NOT EXISTS references_target ON noteReferences(targetId);
PRAGMA user_version = 6;`;

async function replaceReferences(driver: SqlDriver, note: Note) {
  await driver.run('DELETE FROM noteReferences WHERE sourceId = ?', [note.id]);
  for (const ref of noteReferences(note)) {
    await driver.run('INSERT INTO noteReferences (sourceId, targetId) VALUES (?, ?)', [
      ref.sourceId,
      ref.targetId,
    ]);
  }
}
const versionColumns = [
  'id',
  'createdAt',
  'updatedAt',
  'updatedById',
  'deviceId',
  'revisionId',
  'deletedAt',
];
const noteColumns = [
  ...versionColumns,
  'typeId',
  'timestamp',
  'startedAt',
  'authorId',
  'text',
  'textFormat',
  'title',
  'parentId',
  'taskColor',
  'fieldValues',
  'check',
];
const typeColumns = [
  ...versionColumns,
  'name',
  'color',
  'icon',
  'referenceable',
  'hierarchical',
  'searchSymbol',
  'fields',
];
function decodeNote(row: Record<string, unknown>): Note {
  const result: Record<string, unknown> = {
    ...row,
    fieldValues: JSON.parse(row.fieldValues as string),
  };
  if (result.startedAt === null) delete result.startedAt;
  if (result.taskColor === null) delete result.taskColor;
  if (typeof row.check === 'string') result.check = JSON.parse(row.check);
  else delete result.check;
  if (result.title === null) delete result.title;
  // parentId is only present for hierarchical types; query joins their flag.
  if (!result.hierarchical) delete result.parentId;
  delete result.hierarchical;
  return result as unknown as Note;
}
function decodeType(row: Record<string, unknown>): NoteType {
  return {
    ...row,
    referenceable: !!row.referenceable,
    hierarchical: !!row.hierarchical,
    fields: JSON.parse(row.fields as string),
  } as unknown as NoteType;
}

export class SqliteStore implements LocalStore {
  readonly kind = 'SQLite' as const;
  private tail: Promise<unknown> = Promise.resolve();
  private constructor(private driver: SqlDriver) {}
  static async open(driver: SqlDriver) {
    try {
      const [version] = await driver.query('PRAGMA user_version');
      if (Number(version?.user_version ?? 0) > 6)
        throw new Error('Версия SQLite-хранилища новее приложения.');
      await driver.begin();
      try {
        await driver.execute(schema);
        const columns = await driver.query('PRAGMA table_info(notes)');
        if (!columns.some((column) => column.name === 'startedAt'))
          await driver.execute('ALTER TABLE notes ADD COLUMN startedAt TEXT');
        if (!columns.some((column) => column.name === 'check'))
          await driver.execute('ALTER TABLE notes ADD COLUMN "check" TEXT');
        if (!columns.some((column) => column.name === 'taskColor'))
          await driver.execute('ALTER TABLE notes ADD COLUMN taskColor TEXT');
        const operationColumns = await driver.query('PRAGMA table_info(operations)');
        if (!operationColumns.some((column) => column.name === 'clearTaskColor'))
          await driver.execute('ALTER TABLE operations ADD COLUMN clearTaskColor INTEGER');
        if (Number(version?.user_version ?? 0) < 2) {
          const rows = await driver.query('SELECT * FROM notes');
          for (const row of rows) await replaceReferences(driver, decodeNote(row));
        }
        await driver.commit();
      } catch (error) {
        await driver.rollback();
        throw error;
      }
      return new SqliteStore(driver);
    } catch (error) {
      await driver.close();
      throw error;
    }
  }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => {});
    return result;
  }
  transaction<T>(work: (tx: LocalTransaction) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      await this.driver.begin();
      try {
        const noteQuery =
          'SELECT notes.*, noteTypes.hierarchical FROM notes JOIN noteTypes ON noteTypes.id = notes.typeId';
        const put = async (table: string, columns: string[], row: object) => {
          const data = row as Record<string, unknown>;
          const values = columns.map((key) => {
            const value = data[key];
            return key === 'fields' || key === 'fieldValues' || key === 'check'
              ? value === undefined
                ? null
                : JSON.stringify(value)
              : typeof value === 'boolean'
                ? Number(value)
                : ((value as string | null) ?? null);
          });
          await this.driver.run(
            `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')}) ON CONFLICT(id) DO UPDATE SET ${columns
              .filter((c) => c !== 'id')
              .map((c) => `"${c}"=excluded."${c}"`)
              .join(',')}`,
            values,
          );
        };
        const result = await work({
          getNote: async (id) => {
            const [row] = await this.driver.query(`${noteQuery} WHERE notes.id = ?`, [id]);
            return row ? decodeNote(row) : undefined;
          },
          listNotes: async () => (await this.driver.query(noteQuery)).map(decodeNote),
          putNote: async (note) => {
            await put('notes', noteColumns, note);
            await replaceReferences(this.driver, note);
          },
          listReferences: async () =>
            (await this.driver.query('SELECT sourceId, targetId FROM noteReferences')).map(
              (row) => ({ sourceId: String(row.sourceId), targetId: String(row.targetId) }),
            ),
          getType: async (id) => {
            const [row] = await this.driver.query('SELECT * FROM noteTypes WHERE id = ?', [id]);
            return row ? decodeType(row) : undefined;
          },
          listTypes: async () =>
            (await this.driver.query('SELECT * FROM noteTypes')).map(decodeType),
          putType: (type) => put('noteTypes', typeColumns, type),
          listOperations: async () =>
            (await this.driver.query('SELECT * FROM operations ORDER BY sequence')).map(
              ({ clearTaskColor, ...row }) =>
                ({
                  ...row,
                  record: JSON.parse(row.record as string),
                  ...(clearTaskColor === 1 ? { clearTaskColor: true } : {}),
                }) as unknown as ChangeOperation,
            ),
          addOperation: async (op) => {
            await this.driver.run(
              'INSERT INTO operations (operationId, sequence, entity, entityId, baseRevisionId, record, clearTaskColor) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [
                op.operationId,
                op.sequence,
                op.entity,
                op.entityId,
                op.baseRevisionId,
                JSON.stringify(op.record),
                op.clearTaskColor ? 1 : null,
              ],
            );
          },
          deleteOperation: async (id) => {
            await this.driver.run('DELETE FROM operations WHERE operationId = ?', [id]);
          },
          getMeta: async (id) =>
            (await this.driver.query('SELECT value FROM meta WHERE id = ?', [id]))[0]?.value as
              | string
              | undefined,
          putMeta: async (id, value) => {
            await this.driver.run(
              'INSERT INTO meta (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
              [id, value],
            );
          },
        });
        await this.driver.commit();
        return result;
      } catch (error) {
        await this.driver.rollback();
        throw error;
      }
    });
  }
  close() {
    return this.exclusive(() => this.driver.close());
  }
}
