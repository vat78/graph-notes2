import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TYPE_TASK, TYPE_NOTE, DEMO_USER } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { projectTree, type TaskBranch } from '../src/project-tree.ts';
import { lastTaskColor, projectColors } from '../src/project-colors.ts';
import { parseReferences } from '@my-notes/shared/references';

const now = new Date(2026, 11, 6);
const filters = { period: 'all' as const, showCompleted: false, authorId: '' };
function task(id: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    title: id,
    typeId: TYPE_TASK,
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
    fieldValues: {},
    ...extra,
  };
}
const structure = (branches: TaskBranch[]): unknown[] =>
  branches.map(({ task, children }) => [task.id, structure(children)]);

it('inherits the nearest project color and uses the last task reference in the note', () => {
  const colors = projectColors([
    task('root', { taskColor: '#466fb2' }),
    task('child', { parentId: 'root' }),
    task('override', { parentId: 'child', taskColor: '#9b2541' }),
    task('leaf', { parentId: 'override' }),
    task('uncolored'),
    task('deleted', { taskColor: '#ffffff', deletedAt: now.toISOString() }),
    task('not-a-task', { typeId: TYPE_NOTE }),
    task('cycle-a', { parentId: 'cycle-b' }),
    task('cycle-b', { parentId: 'cycle-a' }),
  ]);
  assert.equal(colors.get('child'), '#466fb2');
  assert.equal(colors.get('leaf'), '#9b2541');
  assert.equal(colors.get('cycle-a'), undefined);
  const colorOf = (text: string) => lastTaskColor(parseReferences(text, 'markdown'), colors);
  assert.equal(colorOf('[[child]] [[leaf]] [[child]]'), '#466fb2');
  assert.equal(
    colorOf('[[child]] [[leaf]] [[deleted]] [[not-a-task]] \\[[child]] `[[child]]`'),
    '#9b2541',
  );
  assert.equal(colorOf('[[leaf]] [[uncolored]]'), undefined);
});

describe('project tree', () => {
  it('starts at roots, nests every level and sorts siblings by date then title', () => {
    const notes = [
      task('root'),
      task('later', { parentId: 'root' }),
      task('earlier', { parentId: 'root', fieldValues: { 'field-due-date': '2026-12-06' } }),
      task('grandchild', { parentId: 'earlier' }),
      task('another-root'),
    ];
    const before = structuredClone(notes);
    assert.deepEqual(structure(projectTree(notes, filters, now)), [
      ['another-root', []],
      [
        'root',
        [
          ['earlier', [['grandchild', []]]],
          ['later', []],
        ],
      ],
    ]);
    assert.deepEqual(notes, before);
  });
  it('keeps ancestors outside filters and excludes unrelated branches', () => {
    const notes = [
      task('root', { fieldValues: { 'field-closed': true } }),
      task('middle', { parentId: 'root' }),
      task('matching', {
        parentId: 'middle',
        authorId: 'other',
        fieldValues: { 'field-due-date': '2026-12-06' },
      }),
      task('sibling', { parentId: 'root' }),
      task('unrelated'),
    ];
    assert.deepEqual(
      structure(projectTree(notes, { ...filters, period: 'today', authorId: 'other' }, now)),
      [['root', [['middle', [['matching', []]]]]]],
    );
    assert.deepEqual(projectTree(notes, { ...filters, authorId: 'missing' }, now), []);
  });
  it('keeps the full path to a title match and prunes the rest of the tree', () => {
    const notes = [
      task('root'),
      task('middle', { parentId: 'root' }),
      task('matching', { parentId: 'middle', title: 'Оплатить Т-Банк' }),
      task('child', { parentId: 'matching' }),
      task('sibling', { parentId: 'root' }),
      task('unrelated'),
    ];
    assert.deepEqual(structure(projectTree(notes, { ...filters, query: 'т-банк' }, now)), [
      ['root', [['middle', [['matching', []]]]]],
    ]);
    assert.deepEqual(structure(projectTree(notes, { ...filters, query: 'root' }, now)), [
      ['root', []],
    ]);
  });
  it('shows completed tasks on request and never includes deleted tasks or other types', () => {
    const notes = [
      task('root'),
      task('closed', { parentId: 'root', fieldValues: { 'field-closed': true } }),
      task('deleted', { parentId: 'root', deletedAt: '2026-12-06T00:00:00Z' }),
      task('note', { parentId: 'root', typeId: TYPE_NOTE }),
    ];
    assert.deepEqual(structure(projectTree(notes, filters, now)), [['root', []]]);
    assert.deepEqual(structure(projectTree(notes, { ...filters, showCompleted: true }, now)), [
      ['root', [['closed', []]]],
    ]);
  });
  it('keeps tasks with missing, deleted or unavailable parents reachable from the top', () => {
    const notes = [
      task('a', { parentId: 'missing' }),
      task('b', { parentId: 'deleted' }),
      task('c', { parentId: 'other-type' }),
      task('deleted', { deletedAt: '2026-12-06T00:00:00Z' }),
      task('other-type', { typeId: TYPE_NOTE }),
    ];
    assert.deepEqual(structure(projectTree(notes, filters, now)), [
      ['a', []],
      ['b', []],
      ['c', []],
    ]);
  });
  it('renders cyclic data once without losing unrelated roots', () => {
    const notes = [
      task('a', { parentId: 'b' }),
      task('b', { parentId: 'a' }),
      task('self', { parentId: 'self' }),
      task('root'),
    ];
    assert.deepEqual(structure(projectTree(notes, filters, now)), [
      ['root', []],
      ['a', [['b', []]]],
      ['self', []],
    ]);
  });
});
