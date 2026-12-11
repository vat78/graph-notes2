import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { notesToCsv } from '@my-notes/shared/csv';

function type(id: string, name: string, fields: NoteType['fields'] = []): NoteType {
  return {
    id,
    name,
    color: '#ffffff',
    icon: '📝',
    referenceable: false,
    hierarchical: false,
    searchSymbol: '#',
    fields,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    updatedById: 'user-1',
    deviceId: 'device-1',
    revisionId: null,
    deletedAt: null,
  };
}

function note(id: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    typeId: 'type-note',
    authorId: 'user-1',
    timestamp: '2026-12-05T10:00:00Z',
    text: '',
    textFormat: 'plain',
    fieldValues: {},
    createdAt: '2026-12-05T10:00:00Z',
    updatedAt: '2026-12-05T10:00:00Z',
    updatedById: 'user-1',
    deviceId: 'device-1',
    revisionId: null,
    deletedAt: null,
    ...extra,
  };
}

describe('notesToCsv', () => {
  it('starts with UTF-8 BOM and semicolon-separated header of base columns and extra fields', () => {
    const csv = notesToCsv(
      [],
      [
        type('type-note', 'Note'),
        type('type-task', 'task', [
          { id: 'field-due-date', name: 'Срок', valueType: 'date', required: false },
          { id: 'field-closed', name: 'Закрыта', valueType: 'boolean', required: true },
        ]),
      ],
    );
    assert.ok(csv.startsWith('\uFEFF'));
    assert.equal(
      csv,
      '\uFEFFid;typeId;typeName;title;text;textFormat;timestamp;startedAt;authorId;parentId;createdAt;updatedAt;updatedById;deviceId;revisionId;deletedAt;Срок [field-due-date];Закрыта [field-closed]\r\n',
    );
  });

  it('exports all fields, preserves [[id]] links and parentId, and sorts by createdAt then id', () => {
    const types = [
      type('type-note', 'Note'),
      type('type-task', 'task', [
        { id: 'field-closed', name: 'Закрыта', valueType: 'boolean', required: true },
      ]),
    ];
    const notes = [
      note('note-b', {
        createdAt: '2026-12-06T10:00:00Z',
        text: 'Связь с [[task-1]]',
        startedAt: '2026-12-06T09:00:00Z',
      }),
      note('task-1', {
        typeId: 'type-task',
        title: 'Задача 1',
        parentId: 'project-1',
        createdAt: '2026-12-05T10:00:00Z',
        fieldValues: { 'field-closed': false },
      }),
      note('note-a', {
        createdAt: '2026-12-06T10:00:00Z',
        text: 'Первая',
        revisionId: 'rev-10',
      }),
    ];
    const before = structuredClone(notes);
    const lines = notesToCsv(notes, types).trimEnd().split('\r\n');
    assert.equal(lines.length, 4);
    assert.equal(
      lines[1],
      'task-1;type-task;task;Задача 1;;plain;2026-12-05T10:00:00Z;;user-1;project-1;2026-12-05T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;;;false',
    );
    assert.equal(
      lines[2],
      'note-a;type-note;Note;;Первая;plain;2026-12-05T10:00:00Z;;user-1;;2026-12-06T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;rev-10;;',
    );
    assert.equal(
      lines[3],
      'note-b;type-note;Note;;Связь с [[task-1]];plain;2026-12-05T10:00:00Z;2026-12-06T09:00:00Z;user-1;;2026-12-06T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;;;',
    );
    assert.deepEqual(notes, before);
  });

  it('escapes semicolons, quotes and multiline text according to RFC 4180', () => {
    const types = [
      type('type-note', 'Note', [
        { id: 'f-note', name: 'Комментарий; важный', valueType: 'string', required: false },
      ]),
    ];
    const csv = notesToCsv(
      [
        note('n1', {
          title: 'Заголовок "в кавычках"; сразу',
          text: 'Строка 1\r\nСтрока 2; "цитата"\nСтрока 3',
          fieldValues: { 'f-note': 'а; "б"\r\nв' },
        }),
      ],
      types,
    );
    const lines = csv.split('\r\n');
    assert.equal(
      lines[0],
      '\uFEFFid;typeId;typeName;title;text;textFormat;timestamp;startedAt;authorId;parentId;createdAt;updatedAt;updatedById;deviceId;revisionId;deletedAt;"Комментарий; важный [f-note]"',
    );
    assert.ok(
      csv.includes(
        '"Заголовок ""в кавычках""; сразу";"Строка 1\r\nСтрока 2; ""цитата""\nСтрока 3"',
      ),
    );
    assert.ok(csv.endsWith('"а; ""б""\r\nв"\r\n'));
  });

  it('formats numbers, booleans and empty values without losing zero or false', () => {
    const types = [
      type('type-a', 'A', [
        { id: 'f-num', name: 'Число', valueType: 'number', required: false },
        { id: 'f-bool', name: 'Флаг', valueType: 'boolean', required: false },
        { id: 'f-str', name: 'Строка', valueType: 'string', required: false },
      ]),
      type('type-b', 'B', [
        { id: 'f-num', name: 'Другое число', valueType: 'number', required: false },
      ]),
    ];
    const lines = notesToCsv(
      [
        note('n1', {
          typeId: 'type-a',
          fieldValues: { 'f-num': 0, 'f-bool': true, 'f-str': '' },
        }),
        note('n2', { typeId: 'type-b', fieldValues: { 'f-num': -12.5 } }),
        note('n3', { typeId: 'unknown-type' }),
      ],
      types,
    )
      .trimEnd()
      .split('\r\n');
    assert.equal(
      lines[0],
      '\uFEFFid;typeId;typeName;title;text;textFormat;timestamp;startedAt;authorId;parentId;createdAt;updatedAt;updatedById;deviceId;revisionId;deletedAt;Число / Другое число [f-num];Флаг [f-bool];Строка [f-str]',
    );
    assert.equal(
      lines[1],
      'n1;type-a;A;;;plain;2026-12-05T10:00:00Z;;user-1;;2026-12-05T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;;;0;true;',
    );
    assert.equal(
      lines[2],
      'n2;type-b;B;;;plain;2026-12-05T10:00:00Z;;user-1;;2026-12-05T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;;;-12.5;;',
    );
    assert.equal(
      lines[3],
      'n3;unknown-type;;;;plain;2026-12-05T10:00:00Z;;user-1;;2026-12-05T10:00:00Z;2026-12-05T10:00:00Z;user-1;device-1;;;;;',
    );
  });
});
