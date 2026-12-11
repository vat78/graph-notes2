import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Note } from '@my-notes/shared/notes';
import { excludedParentIds, parentNote, parentOptions, parentPath } from '../src/parent-options.ts';

function record(id: string, title: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    title,
    typeId: 'type-task',
    text: '',
    textFormat: 'plain',
    parentId: null,
    authorId: 'user-demo',
    deviceId: 'device',
    updatedById: 'user-demo',
    createdAt: '2026-12-08T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    timestamp: '2026-12-08T00:00:00Z',
    revisionId: null,
    deletedAt: null,
    fieldValues: {},
    ...extra,
  };
}

const summary = (notes: readonly Note[], typeId: string, editingId?: string, query = '') =>
  parentOptions(notes, typeId, editingId, query).map(({ id, path, depth }) => ({
    id,
    path,
    depth,
  }));

test('parent options include only non-deleted records of the same type with titles', () => {
  const notes = [
    record('root', 'Проект'),
    record('child', 'Задача', { parentId: 'root' }),
    record('deleted', 'Удалённая', { deletedAt: '2026-12-08T01:00:00Z' }),
    record('deleted-child', 'Дочерняя удалённой', { parentId: 'deleted' }),
    record('other-type', 'Фирма', { typeId: 'type-firm' }),
    record('untitled', '', { parentId: 'root' }),
  ];
  const before = structuredClone(notes);
  assert.deepEqual(summary(notes, 'type-task'), [
    { id: 'deleted-child', path: 'Дочерняя удалённой', depth: 0 },
    { id: 'root', path: 'Проект', depth: 0 },
    { id: 'child', path: 'Проект / Задача', depth: 1 },
  ]);
  assert.deepEqual(notes, before);
});

test('completed tasks are excluded from parent candidates, but their open children stay selectable', () => {
  const notes = [
    record('closed-project', 'Завершённый проект', {
      fieldValues: { 'field-closed': true },
    }),
    record('open-child', 'Открытая задача', { parentId: 'closed-project' }),
    record('open-project', 'Активный проект', { fieldValues: { 'field-closed': false } }),
    record('closed-leaf', 'Закрытая задача', {
      parentId: 'open-project',
      fieldValues: { 'field-closed': true },
    }),
    record('firm-closed', 'Фирма', {
      typeId: 'type-firm',
      fieldValues: { 'field-closed': true },
    }),
  ];
  assert.deepEqual(summary(notes, 'type-task'), [
    { id: 'open-project', path: 'Активный проект', depth: 0 },
    {
      id: 'open-child',
      path: 'Завершённый проект / Открытая задача',
      depth: 0,
    },
  ]);
  assert.deepEqual(summary(notes, 'type-task', undefined, 'завершённый'), []);
  assert.deepEqual(
    summary(notes, 'type-firm').map((option) => option.id),
    ['firm-closed'],
  );
});

test('excludedParentIds excludes the edited record and all its descendants without hanging on cycles', () => {
  const notes = [
    record('root', 'Корень'),
    record('child', 'Ребёнок', { parentId: 'root' }),
    record('grandchild', 'Внук', { parentId: 'child' }),
    record('sibling', 'Сосед'),
    record('one', 'Один', { parentId: 'two' }),
    record('two', 'Два', { parentId: 'one' }),
    record('self', 'Сам', { parentId: 'self' }),
  ];
  assert.deepEqual([...excludedParentIds(notes, 'root')].sort(), ['child', 'grandchild', 'root']);
  assert.deepEqual([...excludedParentIds(notes, 'one')].sort(), ['one', 'two']);
  assert.deepEqual([...excludedParentIds(notes, 'missing')], ['missing']);
  assert.deepEqual([...excludedParentIds(notes)], []);
  assert.deepEqual(
    summary(notes, 'type-task', 'root').map((option) => option.id),
    ['sibling', 'two', 'one', 'self'],
  );
});

test('parentPath builds the full path and stops at deleted, missing or cyclic ancestors', () => {
  const notes = [
    record('root', 'Проект'),
    record('stage', 'Этап', { parentId: 'root' }),
    record('leaf', 'Задача', { parentId: 'stage' }),
    record('deleted', 'Удалённый', { deletedAt: '2026-12-08T01:00:00Z' }),
    record('orphan', 'Сирота', { parentId: 'missing' }),
    record('under-deleted', 'Под удалённым', { parentId: 'deleted' }),
    record('other-parent', 'Чужой тип', { typeId: 'type-firm' }),
    record('mixed', 'Смешанный', { parentId: 'other-parent' }),
    record('a', 'А', { parentId: 'b' }),
    record('b', 'Б', { parentId: 'a' }),
  ];
  assert.equal(parentPath(notes, notes[2]), 'Проект / Этап / Задача');
  assert.equal(parentPath(notes, notes[4]), 'Сирота');
  assert.equal(parentPath(notes, notes[5]), 'Под удалённым');
  assert.equal(parentPath(notes, notes[7]), 'Смешанный');
  assert.equal(parentPath(notes, notes[8]), 'Б / А');
});

test('parentNote returns the existing non-deleted parent even when it is closed', () => {
  const notes = [
    record('root', 'Проект', { fieldValues: { 'field-closed': true } }),
    record('child', 'Задача', { parentId: 'root' }),
    record('tag-root', 'Тег', { typeId: 'type-tag' }),
    record('tag-child', 'Вложенный тег', { typeId: 'type-tag', parentId: 'tag-root' }),
    record('deleted-parent', 'Удалённый', { deletedAt: '2026-12-08T01:00:00Z' }),
    record('orphan', 'Сирота', { parentId: 'deleted-parent' }),
    record('missing-child', 'Без родителя в снимке', { parentId: 'missing' }),
  ];
  assert.equal(parentNote(notes, notes[0]), undefined);
  assert.equal(parentNote(notes, notes[1])?.id, 'root');
  assert.equal(parentNote(notes, notes[3])?.id, 'tag-root');
  assert.equal(parentNote(notes, notes[5]), undefined);
  assert.equal(parentNote(notes, notes[6]), undefined);
});

test('parentOptions keeps DFS order with Russian numeric collation and filters by trimmed query', () => {
  const notes = [
    record('p2', 'Проект 2'),
    record('p10', 'Проект 10'),
    record('t10', 'Этап 10', { parentId: 'p2' }),
    record('t2', 'этап 2', { parentId: 'p2' }),
    record('a', 'Альфа', { parentId: 't2' }),
    record('p1', 'Проект 1'),
    record('orphan', 'Ясень', { parentId: 'missing' }),
  ];
  assert.deepEqual(
    summary(notes, 'type-task').map((option) => option.id),
    ['p1', 'p2', 't2', 'a', 't10', 'p10', 'orphan'],
  );
  assert.deepEqual(summary(notes, 'type-task', undefined, '  эТаП  '), [
    { id: 't2', path: 'Проект 2 / этап 2', depth: 1 },
    { id: 't10', path: 'Проект 2 / Этап 10', depth: 1 },
  ]);
  assert.deepEqual(
    summary(notes, 'type-task', undefined, '  ПРОЕКТ 10 ').map((o) => o.id),
    ['p10'],
  );
  assert.deepEqual(summary(notes, 'type-task', undefined, '   '), summary(notes, 'type-task'));
  assert.deepEqual(summary(notes, 'type-task', undefined, 'нет такого'), []);
});
