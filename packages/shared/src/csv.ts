import type { FieldValue, Note, NoteType } from './notes.js';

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
  const headers = [
    ...BASE_COLUMNS,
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
        ...fieldIds.map((id) => formatFieldValue(note.fieldValues[id])),
      ]
        .map(escapeCell)
        .join(';'),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
