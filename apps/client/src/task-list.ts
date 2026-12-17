import { TYPE_TASK } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';

export type TaskPeriod = 'today' | 'week' | 'month' | 'undated' | 'all';
export type TaskFilters = {
  period: TaskPeriod;
  showCompleted: boolean;
  authorId?: string;
  query?: string;
};

export function taskDueDate(task: Note): string | undefined {
  const value = task.fieldValues['field-due-date'];
  return typeof value === 'string' && value ? value : undefined;
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function selectTasks(notes: Note[], filters: TaskFilters, now: Date): Note[] {
  const tasks = notes.filter((note) => note.typeId === TYPE_TASK && !note.deletedAt);
  // Determine leaves before applying filters: even a completed child hides its parent.
  const parents = new Set(tasks.map((task) => task.parentId).filter(Boolean));
  return filterTasks(tasks, filters, now).filter((task) => !parents.has(task.id));
}

export function filterTasks(notes: Note[], filters: TaskFilters, now: Date): Note[] {
  const search = filters.query?.trim().toLocaleLowerCase('ru');
  const today = localDate(now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const startOfWeek = localDate(monday);
  const endOfWeek = localDate(sunday);
  return notes
    .filter((task) => {
      if (task.typeId !== TYPE_TASK || task.deletedAt) return false;
      if (!filters.showCompleted && task.fieldValues['field-closed'] === true) return false;
      if (filters.authorId && task.authorId !== filters.authorId) return false;
      if (search && !(task.title ?? '').toLocaleLowerCase('ru').includes(search)) return false;
      const due = taskDueDate(task);
      switch (filters.period) {
        case 'today':
          return due === today;
        case 'week':
          return due !== undefined && due >= startOfWeek && due <= endOfWeek;
        case 'month':
          return due !== undefined && due.slice(0, 7) === today.slice(0, 7);
        case 'undated':
          return due === undefined;
        case 'all':
          return true;
      }
    })
    .sort((a, b) => {
      const aDate = taskDueDate(a) ?? '9999-99-99';
      const bDate = taskDueDate(b) ?? '9999-99-99';
      return (
        aDate.localeCompare(bDate) ||
        (a.title ?? '').localeCompare(b.title ?? '', 'ru') ||
        a.id.localeCompare(b.id)
      );
    });
}
