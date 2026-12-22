import type { FieldDefinition, FieldValue, Note, NoteType } from './notes.js';
import { validTaskColor } from './notes.js';

const BASE_COLUMNS = [
  'id',
  'typeId',
  'typeName',
  'title',
  'text',
  'textFormat',
  'timestamp',
  'startedAt',
  'authorId',
  'parentId',
  'createdAt',
  'updatedAt',
  'updatedById',
  'deviceId',
  'revisionId',
  'deletedAt',
] as const;

const REQUIRED_COLUMNS = [
  'id',
  'typeId',
  'text',
  'textFormat',
  'timestamp',
  'authorId',
  'createdAt',
] as const;

function escapeCell(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function formatFieldValue(value: FieldValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

/**
 * Exports active records of every type with all fields. Semicolon-separated with a UTF-8 BOM
 * so spreadsheet editors open Cyrillic text and columns correctly. Raw `[[id]]` references in
 * `text` and `parentId` are preserved so relations can be restored on import.
 */
export function notesToCsv(notes: Note[], types: NoteType[]): string {
  const extraFieldNames = new Map<string, string[]>();
  for (const type of types) {
    for (const field of type.fields) {
      const names = extraFieldNames.get(field.id) ?? [];
      if (!names.includes(field.name)) names.push(field.name);
      extraFieldNames.set(field.id, names);
    }
  }
  const fieldIds = [...extraFieldNames.keys()];
  const includeCheck = notes.some((note) => note.check);
  const includeTaskColor = notes.some((note) => note.taskColor);
  const headers = [
    ...BASE_COLUMNS,
    ...(includeCheck ? ['check'] : []),
    ...(includeTaskColor ? ['taskColor'] : []),
    ...fieldIds.map((id) => `${extraFieldNames.get(id)!.join(' / ')} [${id}]`),
  ];
  const typeNames = new Map(types.map((type) => [type.id, type.name]));
  const sorted = [...notes].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const lines = [
    headers.map(escapeCell).join(';'),
    ...sorted.map((note) =>
      [
        note.id,
        note.typeId,
        typeNames.get(note.typeId) ?? '',
        note.title ?? '',
        note.text,
        note.textFormat,
        note.timestamp,
        note.startedAt ?? '',
        note.authorId,
        note.parentId ?? '',
        note.createdAt,
        note.updatedAt,
        note.updatedById,
        note.deviceId,
        note.revisionId ?? '',
        note.deletedAt ?? '',
        ...(includeCheck ? [note.check ? JSON.stringify(note.check) : ''] : []),
        ...(includeTaskColor ? [note.taskColor ?? ''] : []),
        ...fieldIds.map((id) => formatFieldValue(note.fieldValues[id])),
      ]
        .map(escapeCell)
        .join(';'),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

interface CsvRow {
  line: number;
  cells: string[];
}

function parseCsvRows(input: string): CsvRow[] {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let i = 0;
  const endRow = () => {
    if (cell !== '' || quoted || cells.length > 0) {
      cells.push(cell);
      rows.push({ line: startLine, cells });
    }
    cells = [];
    cell = '';
    quoted = false;
  };
  while (i < text.length) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      if (char === '\n') line++;
      else if (char === '\r' && text[i + 1] !== '\n') line++;
      cell += char;
      i++;
      continue;
    }
    if (char === '"' && cell === '' && !quoted) {
      inQuotes = true;
      quoted = true;
      i++;
      continue;
    }
    if (char === ';') {
      cells.push(cell);
      cell = '';
      quoted = false;
      i++;
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      i++;
      endRow();
      line++;
      startLine = line;
      continue;
    }
    cell += char;
    i++;
  }
  if (inQuotes) throw new Error(`Строка ${startLine}: незакрытая кавычка в CSV-файле.`);
  endRow();
  return rows;
}

function extraFieldId(header: string): string | undefined {
  if (
    ['check', 'taskColor'].includes(header) ||
    (BASE_COLUMNS as readonly string[]).includes(header)
  )
    return undefined;
  const match = /^(.*)\[([^\]]+)\]$/.exec(header);
  if (!match) throw new Error(`Неизвестная колонка CSV: «${header}».`);
  return match[2];
}

function parseFieldCell(raw: string, field: FieldDefinition, line: number): FieldValue {
  if (field.valueType === 'boolean') {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new Error(`Строка ${line}: поле «${field.name}» должно быть true или false.`);
  }
  if (field.valueType === 'number') {
    const value = Number(raw.trim());
    if (raw.trim() === '' || !Number.isFinite(value))
      throw new Error(`Строка ${line}: поле «${field.name}» должно быть числом.`);
    return value;
  }
  return raw;
}

/**
 * Parses the notesToCsv format back into notes, resolving extra field types via `types`.
 * Column order comes from the header. `revisionId` is intentionally ignored: only the server
 * assigns revisions, so imported notes must sync with `baseRevisionId` null or their local one.
 */
export function csvToNotes(csv: string, types: NoteType[]): Note[] {
  const rows = parseCsvRows(csv);
  if (!rows.length) return [];
  const headers = rows[0].cells;
  if (new Set(headers).size !== headers.length)
    throw new Error('В заголовке CSV есть повторяющиеся колонки.');
  for (const column of REQUIRED_COLUMNS) {
    if (!headers.includes(column)) throw new Error(`В CSV-файле отсутствует колонка «${column}».`);
  }
  const columnIndex = new Map(headers.map((header, index) => [header, index]));
  const cellAt = (cells: string[], name: string) => {
    const index = columnIndex.get(name);
    return index === undefined ? '' : (cells[index] ?? '');
  };
  const extraColumns = headers
    .map((header, index) => ({ index, fieldId: extraFieldId(header) }))
    .filter((column): column is { index: number; fieldId: string } => column.fieldId !== undefined);
  const typesById = new Map(types.map((type) => [type.id, type]));
  return rows.slice(1).map(({ line, cells }) => {
    if (cells.length > headers.length)
      throw new Error(`Строка ${line}: количество колонок не совпадает с заголовком.`);
    const id = cellAt(cells, 'id').trim();
    if (!id) throw new Error(`Строка ${line}: пустой id записи.`);
    const typeId = cellAt(cells, 'typeId').trim();
    const type = typesById.get(typeId);
    if (!type || type.deletedAt)
      throw new Error(
        `Строка ${line} (${id}): тип «${typeId}» не найден локально. Сначала синхронизируйте типы с сервера.`,
      );
    const textFormat = cellAt(cells, 'textFormat').trim();
    if (!['plain', 'markdown', 'html'].includes(textFormat))
      throw new Error(`Строка ${line} (${id}): неизвестный формат текста «${textFormat}».`);
    if (cellAt(cells, 'deletedAt').trim())
      throw new Error(`Строка ${line} (${id}): импорт удалённых записей не поддерживается.`);
    const title = cellAt(cells, 'title').trim();
    const startedAt = cellAt(cells, 'startedAt').trim();
    const parentId = cellAt(cells, 'parentId').trim();
    const taskColor = cellAt(cells, 'taskColor').trim() || undefined;
    if (!validTaskColor(typeId, taskColor))
      throw new Error(`Строка ${line} (${id}): неверный цвет проекта.`);
    const createdAt = cellAt(cells, 'createdAt').trim();
    const rawCheck = cellAt(cells, 'check');
    let check: Note['check'];
    if (rawCheck) {
      try {
        check = JSON.parse(rawCheck) as Note['check'];
      } catch {
        throw new Error(`Строка ${line} (${id}): неверный журнал проверки.`);
      }
    }
    const fieldValues: Record<string, FieldValue> = {};
    for (const { index, fieldId } of extraColumns) {
      const raw = cells[index] ?? '';
      if (raw === '') continue;
      const field = type.fields.find((candidate) => candidate.id === fieldId);
      if (!field)
        throw new Error(
          `Строка ${line} (${id}): поле «${fieldId}» не определено у типа «${type.name}».`,
        );
      fieldValues[fieldId] = parseFieldCell(raw, field, line);
    }
    return {
      id,
      typeId,
      text: cellAt(cells, 'text'),
      textFormat: textFormat as Note['textFormat'],
      timestamp: cellAt(cells, 'timestamp').trim(),
      ...(startedAt ? { startedAt } : {}),
      authorId: cellAt(cells, 'authorId').trim(),
      ...(title ? { title } : {}),
      ...(parentId ? { parentId } : type.hierarchical ? { parentId: null } : {}),
      ...(taskColor ? { taskColor } : {}),
      fieldValues,
      ...(rawCheck ? { check } : {}),
      createdAt,
      updatedAt: cellAt(cells, 'updatedAt').trim() || createdAt,
      updatedById: cellAt(cells, 'updatedById').trim(),
      deviceId: cellAt(cells, 'deviceId').trim(),
      revisionId: null,
      deletedAt: null,
    };
  });
}
