import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TYPE_TASK, TYPE_NOTE, DEMO_USER } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { groupTasks, selectTasks } from '../src/task-list.ts';
import { syncFixture } from './sync-fixture.ts';

const now = new Date(2026, 11, 6, 23, 30);
const defaults = { period: 'week' as const, showCompleted: false, authorId: '' };
function task(id: string, due?: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    typeId: TYPE_TASK,
    title: id,
    text: '',
    textFormat: 'plain',
    authorId: DEMO_USER,
    parentId: null,
    createdAt: '2026-12-06T00:00:00Z',
    updatedAt: '2026-12-06T00:00:00Z',
    timestamp: '2026-12-06T00:00:00Z',
    updatedById: DEMO_USER,
    deviceId: 'test-device',
    revisionId: null,
    deletedAt: null,
    fieldValues: due ? { 'field-due-date': due, 'field-closed': false } : { 'field-closed': false },
    ...extra,
  };
}
const ids = (notes: Note[]) => notes.map((note) => note.id);

describe('task list', () => {
  it('selects active leaves before applying completion, author and date filters', () => {
    const notes = [
      task('parent', '2026-12-01'),
      task('child', '2027-01-01', {
        parentId: 'parent',
        authorId: 'other',
        fieldValues: { 'field-closed': true },
      }),
      task('leaf', '2026-12-06'),
      task('deleted-parent-child', '2026-12-02', {
        parentId: 'leaf',
        deletedAt: '2026-12-06T00:00:00Z',
      }),
      task('note', '2026-12-03', { typeId: TYPE_NOTE }),
    ];
    assert.deepEqual(ids(selectTasks(notes, defaults, now)), ['leaf']);
    assert.deepEqual(
      ids(selectTasks(notes, { ...defaults, period: 'all', showCompleted: true }, now)),
      ['leaf', 'child'],
    );
  });
  it('sorts dates ascending, undated last, with deterministic ties', () => {
    const notes = [
      task('z'),
      task('b', '2026-12-06'),
      task('a', '2026-12-06'),
      task('first', '2026-11-30'),
    ];
    const original = ids(notes);
    assert.deepEqual(ids(selectTasks(notes, { ...defaults, period: 'all' }, now)), [
      'first',
      'a',
      'b',
      'z',
    ]);
    assert.deepEqual(ids(notes), original);
  });
  it('handles today, calendar week, calendar month, undated and all', () => {
    const notes = [
      task('previous', '2026-11-29'),
      task('monday', '2026-11-30'),
      task('today', '2026-12-06'),
      task('next', '2026-12-07'),
      task('last', '2026-12-31'),
      task('january', '2027-01-01'),
      task('undated'),
    ];
    assert.deepEqual(ids(selectTasks(notes, defaults, now)), ['monday', 'today']);
    assert.deepEqual(ids(selectTasks(notes, { ...defaults, period: 'today' }, now)), ['today']);
    assert.deepEqual(ids(selectTasks(notes, { ...defaults, period: 'month' }, now)), [
      'today',
      'next',
      'last',
    ]);
    assert.deepEqual(ids(selectTasks(notes, { ...defaults, period: 'undated' }, now)), ['undated']);
    assert.equal(selectTasks(notes, { ...defaults, period: 'all' }, now).length, notes.length);
    assert.deepEqual(ids(selectTasks(notes, defaults, new Date(2026, 11, 7))), ['next']);
    assert.deepEqual(ids(selectTasks(notes, defaults, new Date(2027, 0, 1))), ['last', 'january']);
  });
  it('combines completion, period and author independently', () => {
    const notes = [
      task('own', '2026-12-06'),
      task('other', '2026-12-06', { authorId: 'other' }),
      task('closed', undefined, {
        authorId: 'other',
        fieldValues: { 'field-due-date': '2026-12-06', 'field-closed': true },
      }),
    ];
    assert.deepEqual(ids(selectTasks(notes, { ...defaults, authorId: 'other' }, now)), ['other']);
    assert.deepEqual(
      ids(selectTasks(notes, { ...defaults, authorId: 'other', showCompleted: true }, now)),
      ['closed', 'other'],
    );
    assert.deepEqual(selectTasks(notes, { ...defaults, authorId: 'missing' }, now), []);
  });
  it('matches a title substring while keeping the date, completion and leaf filters', () => {
    const note = { title: 'Оплатить Т-Банк' };
    const notes = [
      task('parent', '2026-12-06', note),
      task('child', '2026-12-06', { parentId: 'parent', text: note.title }),
      task('matching', '2026-12-06', note),
      task('later', '2026-12-07', note),
      task('closed', undefined, {
        ...note,
        fieldValues: { 'field-due-date': '2026-12-06', 'field-closed': true },
      }),
    ];
    const filters = { ...defaults, query: '  т-БАНК  ' };
    assert.deepEqual(ids(selectTasks(notes, filters, now)), ['matching']);
    assert.deepEqual(ids(selectTasks(notes, { ...filters, query: 'ТБанк' }, now)), []);
    assert.deepEqual(
      selectTasks(notes, { ...filters, query: ' ' }, now),
      selectTasks(notes, defaults, now),
    );
  });
  it('uses the device calendar date near midnight rather than the UTC date', () => {
    const local = new Date(2026, 11, 6, 0, 15);
    assert.deepEqual(
      ids(
        selectTasks(
          [task('local', '2026-12-06'), task('other', '2026-12-05')],
          { ...defaults, period: 'today' },
          local,
        ),
      ),
      ['local'],
    );
  });
});

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: filtering leaves preserves records and queue after reopening`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const parent = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Project',
        text: '',
        textFormat: 'plain',
      });
      const child = await service.saveNote({
        typeId: TYPE_TASK,
        title: 'Next task',
        parentId: parent.id,
        text: '',
        textFormat: 'plain',
        fieldValues: { 'field-due-date': '2026-12-06', 'field-closed': false },
      });
      const before = await service.snapshot();
      assert.deepEqual(ids(selectTasks(before.notes, defaults, now)), [child.id]);
      service = await fixture.open(0);
      const after = await service.snapshot();
      assert.deepEqual(after.notes, before.notes);
      assert.deepEqual(after.operations, before.operations);
      assert.deepEqual(ids(selectTasks(after.notes, defaults, now)), [child.id]);
    } finally {
      await fixture.close();
    }
  });
}

it('groups visible tasks by local day across New Year without marking finished tasks overdue', () => {
  const closed = task('closed', undefined, {
    fieldValues: { 'field-due-date': '2026-12-29', 'field-closed': true },
  });
  const tasks = [
    task('old', '2026-12-28'),
    closed,
    task('today', '2026-12-31'),
    task('first', '2027-01-01'),
    task('second', '2027-01-01'),
    task('later', '2027-01-02'),
    task('undated'),
  ];
  const groups = groupTasks(tasks, new Date(2026, 11, 31, 23, 59));
  assert.deepEqual(ids(groups.get('Просрочено')!), ['old']);
  assert.deepEqual(ids(groups.get('Прошедшие даты')!), ['closed']);
  assert.deepEqual(ids(groups.get('Сегодня')!), ['today']);
  assert.deepEqual(ids(groups.get('Завтра')!), ['first', 'second']);
  assert.deepEqual(ids(groups.get('Без даты')!), ['undated']);
  assert.deepEqual(Array.from(groups.values()).flat(), tasks);
});
