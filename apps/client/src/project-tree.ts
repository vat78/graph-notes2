import type { Note } from '@my-notes/shared/notes';
import { filterTasks, type TaskFilters } from './task-list';

export interface TaskBranch {
  task: Note;
  children: TaskBranch[];
}

export function projectTree(notes: Note[], filters: TaskFilters, now: Date): TaskBranch[] {
  const tasks = filterTasks(notes, { period: 'all', showCompleted: true, authorId: '' }, now);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const included = new Set<string>();
  for (const match of filterTasks(notes, filters, now)) {
    let task: Note | undefined = match;
    // Keep the path to each match, including ancestors outside the filters.
    while (task && !included.has(task.id)) {
      included.add(task.id);
      task = task.parentId ? byId.get(task.parentId) : undefined;
    }
  }
  const children = new Map<string, Note[]>();
  const visible = tasks.filter((task) => included.has(task.id));
  for (const task of visible) {
    if (!task.parentId || !included.has(task.parentId)) continue;
    const siblings = children.get(task.parentId) ?? [];
    siblings.push(task);
    children.set(task.parentId, siblings);
  }
  const visited = new Set<string>();
  const branch = (task: Note): TaskBranch => {
    visited.add(task.id);
    const descendants: TaskBranch[] = [];
    for (const child of children.get(task.id) ?? []) {
      if (!visited.has(child.id)) descendants.push(branch(child));
    }
    return { task, children: descendants };
  };
  const roots = visible
    .filter((task) => !task.parentId || !included.has(task.parentId))
    .map(branch);
  // A partial sync can leave missing parents or cycles. Keep every task reachable.
  for (const task of visible) {
    if (!visited.has(task.id)) roots.push(branch(task));
  }
  return roots;
}
