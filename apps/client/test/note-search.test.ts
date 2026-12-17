import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TYPE_NOTE, TYPE_TASK, TYPE_TECHNICAL } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { searchDocuments, searchExcerpt, searchNotes } from '../src/note-search.ts';

const timestamp = '2026-12-16T10:00:00Z';
const version = {
  createdAt: timestamp,
  updatedAt: timestamp,
  updatedById: 'user',
  deviceId: 'device',
  revisionId: null,
  deletedAt: null,
};
function note(id: string, fields: Partial<Note>): Note {
  return {
    ...version,
    id,
    typeId: TYPE_NOTE,
    timestamp,
    authorId: 'user',
    text: '',
    textFormat: 'plain',
    fieldValues: {},
    ...fields,
  };
}

test('search requires every term, handles Cyrillic and punctuation, and ranks titles before text', () => {
  const documents = searchDocuments(
    [
      note('body', { text: 'Отчёт по C++', timestamp: '2026-12-17T10:00:00Z' }),
      note('title', { title: 'Отчёт', text: 'C++' }),
      note('partial', { title: 'Отчёт' }),
      note('other', { text: 'Отчёт по C#' }),
      note('deleted', { title: 'Отчёт по C++', deletedAt: timestamp }),
      note('technical', { typeId: TYPE_TECHNICAL, text: 'Отчёт по C++' }),
    ],
    [],
  );
  assert.equal(searchNotes(documents, ' \n '), undefined);
  assert.deepEqual(searchNotes(documents, '[*')?.hits, []);
  const result = searchNotes(documents, '  C++   ОТЧЕТ ')!;
  assert.deepEqual(
    result.hits.map(({ note }) => note.id),
    ['title', 'body'],
  );
  assert.deepEqual('Отчёт по C++'.match(result.highlight), ['Отчёт', 'C++']);
  const text = 'фоновый текст '.repeat(20) + 'Отчёт по C++';
  const excerpt = searchExcerpt(text, result.highlight);
  assert.ok(excerpt.startsWith('…'));
  assert.ok(excerpt.endsWith('Отчёт по C++'));
});

test('linked titles participate in search as displayed, including after a rename', () => {
  const task: NoteType = {
    ...version,
    id: TYPE_TASK,
    name: 'task',
    color: '#fff3cd',
    icon: '☑',
    referenceable: true,
    hierarchical: true,
    searchSymbol: '&',
    fields: [],
  };
  const link = note('log', { text: 'Созвон по [[task-id]]', textFormat: 'markdown' });
  const initial = note('task-id', { typeId: TYPE_TASK, title: 'Т-Банк' });
  const documents = searchDocuments([link, initial], [task]);
  assert.deepEqual(
    searchNotes(documents, 'созвон Т-Б')?.hits.map(({ note }) => note.id),
    ['log'],
  );
  assert.deepEqual(searchNotes(documents, 'task-id')?.hits, []);
  const renamed = searchDocuments([link, { ...initial, title: 'Новый проект' }], [task]);
  assert.deepEqual(searchNotes(renamed, 'Т-Банк')?.hits, []);
  assert.equal(searchNotes(renamed, 'Созвон проект')?.hits[0].text, 'Созвон по Новый проект');
});
