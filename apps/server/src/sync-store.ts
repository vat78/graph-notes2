import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { ChangeOperation, Note, NoteType } from '@my-notes/shared/notes';
import type { ChangePage, PushResult, ServerChange } from '@my-notes/shared/sync';
import { noteReferences } from '@my-notes/shared/references';
import {
  TYPE_CHECK,
  TYPE_PAGE,
  TYPE_TASK,
  TYPE_TECHNICAL,
  TYPE_USER,
  DEMO_USER,
  isCheckedNote,
  validCheck,
} from '@my-notes/shared/local-notes';

class ValidationError extends Error {}

export class SyncStore {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS records (entity TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(entity,id));
      CREATE TABLE IF NOT EXISTS changes (sequence INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL);`);
  }
  private get(entity: ChangeOperation['entity'], id: string): Note | NoteType | undefined {
    const row = this.db
      .prepare('SELECT data FROM records WHERE entity = ? AND id = ?')
      .get(entity, id);
    return row ? JSON.parse(String(row.data)) : undefined;
  }
  private list(entity: ChangeOperation['entity']): (Note | NoteType)[] {
    return this.db
      .prepare('SELECT data FROM records WHERE entity = ?')
      .all(entity)
      .map((row) => JSON.parse(String(row.data)));
  }
  private validate(op: ChangeOperation, previous?: Note | NoteType) {
    const record = op.record;
    if (previous && previous.deletedAt)
      throw new ValidationError('Удалённую запись нельзя изменять или восстанавливать.');
    if (previous && record.createdAt !== previous.createdAt)
      throw new ValidationError('Время создания неизменно.');
    if (record.deletedAt && (record.updatedAt !== record.deletedAt || !previous))
      throw new ValidationError('Неверный маркер удаления.');
    if (op.entity === 'noteType') {
      const type = record as NoteType;
      const types = this.list('noteType') as NoteType[];
      if (type.deletedAt) throw new ValidationError('Удаление типов пока не поддерживается.');
      if (types.some((t) => t.id !== type.id && !t.deletedAt && t.name === type.name))
        throw new ValidationError('Название типа занято.');
      if (type.referenceable && !type.searchSymbol.trim())
        throw new ValidationError('Нужен символ поиска.');
      if (
        type.id === TYPE_PAGE &&
        (type.name !== 'page' || !type.referenceable || type.hierarchical || type.fields.length)
      )
        throw new ValidationError('Структура и название типа page фиксированы.');
      if (
        type.id === TYPE_CHECK &&
        (type.name !== 'check' || !type.referenceable || type.hierarchical || type.fields.length)
      )
        throw new ValidationError('Структура и название типа check фиксированы.');
      if (
        new Set(type.fields.map((f) => f.id)).size !== type.fields.length ||
        new Set(type.fields.map((f) => f.name)).size !== type.fields.length
      )
        throw new ValidationError('Поля должны быть уникальны.');
      if (previous) {
        const old = previous as NoteType;
        const structureChanged =
          old.referenceable !== type.referenceable ||
          old.hierarchical !== type.hierarchical ||
          JSON.stringify(old.fields) !== JSON.stringify(type.fields);
        if (
          (['type-note', 'type-user', TYPE_TECHNICAL].includes(type.id) &&
            (old.name !== type.name || structureChanged)) ||
          (structureChanged && (this.list('note') as Note[]).some((n) => n.typeId === type.id))
        )
          throw new ValidationError('Структура используемого или встроенного типа защищена.');
      }
      return;
    }
    const note = record as Note;
    if (!validCheck(note)) throw new ValidationError('Неверное расписание или журнал проверки.');
    const oldNote = previous as Note | undefined;
    if (isCheckedNote(oldNote) && isCheckedNote(note)) {
      const dates = new Set(note.check.results.map((result) => result.scheduledAt));
      if (oldNote.check.results.some((result) => !dates.has(result.scheduledAt)))
        throw new ValidationError('Нельзя удалить результат из журнала проверки.');
    }
    if (
      note.startedAt !== undefined &&
      (typeof note.startedAt !== 'string' ||
        !Number.isFinite(Date.parse(note.startedAt)) ||
        Date.parse(note.startedAt) > Date.parse(note.timestamp))
    )
      throw new ValidationError('Неверный интервал заметки.');
    const notes = (this.list('note') as Note[]).filter((n) => !n.deletedAt);
    const type = this.get('noteType', note.typeId) as NoteType | undefined;
    if (!type || type.deletedAt) throw new ValidationError('Тип недоступен.');
    if (previous && note.typeId !== (previous as Note).typeId)
      throw new ValidationError('Тип неизменен.');
    // Merging user records redirects authorship too. The live user is validated below.
    if (note.deletedAt) {
      if (note.id === DEMO_USER)
        throw new ValidationError('Тестовый пользователь нужен прототипу.');
      if (notes.some((n) => n.parentId === note.id))
        throw new ValidationError('У записи есть дочерние записи.');
      if (notes.some((n) => n.id !== note.id && n.authorId === note.id))
        throw new ValidationError('У записи есть авторские записи.');
      if (
        notes.some(
          (n) =>
            n.id !== note.id &&
            n.typeId !== TYPE_TECHNICAL &&
            noteReferences(n).some((r) => r.targetId === note.id),
        )
      )
        throw new ValidationError('На запись есть входящие ссылки.');
      return;
    }
    if (type.referenceable ? !note.title?.trim() : note.title !== undefined)
      throw new ValidationError('Неверный заголовок.');
    if (note.title && notes.some((n) => n.id !== note.id && n.title === note.title))
      throw new ValidationError('Заголовок занят.');
    if (!type.hierarchical && note.parentId !== undefined)
      throw new ValidationError('Тип не поддерживает родителя.');
    const seen = new Set([note.id]);
    let parentId = note.parentId;
    while (parentId) {
      if (seen.has(parentId)) throw new ValidationError('Цикл в дереве.');
      seen.add(parentId);
      const parent = notes.find((n) => n.id === parentId);
      if (!parent || parent.typeId !== note.typeId)
        throw new ValidationError('Родитель недоступен.');
      parentId = parent.parentId;
    }
    const author = notes.find((n) => n.id === note.authorId);
    if (
      !(note.id === DEMO_USER && note.typeId === TYPE_USER) &&
      (!author || author.typeId !== TYPE_USER)
    )
      throw new ValidationError('Автор недоступен.');
    if (Object.keys(note.fieldValues).some((id) => !type.fields.some((f) => f.id === id)))
      throw new ValidationError('Неизвестное поле.');
    for (const field of type.fields) {
      const value = note.fieldValues[field.id];
      if (value === undefined) {
        if (field.required) throw new ValidationError('Обязательное поле не заполнено.');
        continue;
      }
      const valid =
        field.valueType === 'date'
          ? typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            Number.isFinite(Date.parse(value)) &&
            new Date(value).toISOString().slice(0, 10) === value
          : field.valueType === 'datetime'
            ? typeof value === 'string' && Number.isFinite(Date.parse(value))
            : typeof value === field.valueType &&
              (typeof value !== 'number' || Number.isFinite(value));
      if (!valid || (field.required && value === ''))
        throw new ValidationError('Неверное значение поля.');
    }
  }
  push(operation: ChangeOperation): PushResult {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const payload = JSON.stringify(operation);
      const receipt = this.db
        .prepare('SELECT payload, result FROM receipts WHERE id = ?')
        .get(operation.operationId);
      if (receipt) {
        // Reusing an ID with a different payload is a client error, never a new write.
        const result: PushResult =
          receipt.payload === payload
            ? JSON.parse(String(receipt.result))
            : {
                status: 'rejected',
                message: 'operationId уже использован для другого содержимого.',
              };
        this.db.exec('COMMIT');
        return result;
      }
      const previous = this.get(operation.entity, operation.entityId);
      let result: PushResult;
      // The target deletion cascades first. A queued identical technical tombstone
      // joins that committed event instead of conflicting or emitting another event.
      const content = (record: Note | NoteType) =>
        JSON.stringify(
          Object.entries(record)
            .filter(([name]) => name !== 'revisionId')
            .sort(([a], [b]) => a.localeCompare(b)),
        );
      if (
        operation.entity === 'note' &&
        (operation.record as Note).typeId === TYPE_TECHNICAL &&
        operation.record.deletedAt &&
        previous?.deletedAt &&
        content(previous) === content(operation.record)
      ) {
        const event = this.db
          .prepare(
            "SELECT sequence FROM changes WHERE entity = ? AND json_extract(data, '$.id') = ? ORDER BY sequence DESC LIMIT 1",
          )
          .get(operation.entity, operation.entityId)!;
        result = {
          status: 'accepted',
          change: { sequence: Number(event.sequence), entity: operation.entity, record: previous },
        };
      } else if (
        (previous?.revisionId ?? null) !== operation.baseRevisionId ||
        (!previous && operation.baseRevisionId !== null)
      ) {
        result = { status: 'conflict', current: previous ?? null };
      } else {
        try {
          this.validate(operation, previous);
          if (operation.entity === 'note' && operation.record.deletedAt) {
            for (const technical of this.list('note') as Note[]) {
              if (
                technical.id !== operation.entityId &&
                !technical.deletedAt &&
                technical.typeId === TYPE_TECHNICAL &&
                noteReferences(technical).some((ref) => ref.targetId === operation.entityId)
              ) {
                this.write('note', {
                  ...technical,
                  deletedAt: operation.record.deletedAt,
                  updatedAt: operation.record.updatedAt,
                  updatedById: operation.record.updatedById,
                  deviceId: operation.record.deviceId,
                });
              }
            }
          }
          let record = operation.record;
          if (operation.entity === 'note') {
            const note = record as Note;
            const previousColor = (previous as Note | undefined)?.taskColor;
            if (
              note.typeId === TYPE_TASK &&
              note.taskColor === undefined &&
              previousColor !== undefined &&
              !operation.clearTaskColor
            ) {
              record = { ...note, taskColor: previousColor };
            }
          }
          result = { status: 'accepted', change: this.write(operation.entity, record) };
        } catch (error) {
          // Storage failures always roll back the record, cascade, log and receipt.
          if (!(error instanceof ValidationError)) throw error;
          result = { status: 'rejected', message: error.message };
        }
      }
      this.db
        .prepare('INSERT INTO receipts (id,payload,result) VALUES (?,?,?)')
        .run(operation.operationId, payload, JSON.stringify(result));
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private write(entity: ChangeOperation['entity'], input: Note | NoteType): ServerChange {
    const record = { ...input, revisionId: randomUUID() };
    this.db
      .prepare(
        'INSERT INTO records (entity,id,data) VALUES (?,?,?) ON CONFLICT(entity,id) DO UPDATE SET data=excluded.data',
      )
      .run(entity, record.id, JSON.stringify(record));
    const entry = this.db
      .prepare('INSERT INTO changes (entity,data) VALUES (?,?)')
      .run(entity, JSON.stringify(record));
    return { sequence: Number(entry.lastInsertRowid), entity, record };
  }
  pull(cursor: string): ChangePage {
    const rows = this.db
      .prepare(
        'SELECT sequence, entity, data FROM changes WHERE sequence > ? ORDER BY sequence LIMIT 101',
      )
      .all(Number(cursor));
    const changes: ServerChange[] = rows.slice(0, 100).map((row) => ({
      sequence: Number(row.sequence),
      entity: row.entity as ServerChange['entity'],
      record: JSON.parse(String(row.data)),
    }));
    return {
      changes,
      cursor: String(changes.at(-1)?.sequence ?? cursor),
      hasMore: rows.length > 100,
    };
  }
  close() {
    this.db.close();
  }
}
