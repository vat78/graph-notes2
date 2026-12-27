import { TYPE_CHECK, TYPE_TASK } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { localDate } from './note-time';

export type TaskPeriod = 'today' | 'week' | 'month' | 'undated' | 'all';
export type TaskFilters = {
  period: TaskPeriod;
  showCompleted: boolean;
  authorId?: string;
  query?: string;
};

export function taskDueDate(task: Note): string | undefined {
  if (task.typeId === TYPE_CHECK) return localDate(new Date(task.timestamp));
  const value = task.fieldValues['field-due-date'];
  return typeof value === 'string' && value ? value : undefined;
}

export function selectTasks(notes: Note[], filters: TaskFilters, now: Date): Note[] {
  const tasks = notes.filter(
    (note) => [TYPE_TASK, TYPE_CHECK].includes(note.typeId) && !note.deletedAt,
  );
  // Determine leaves before applying filters: even a completed child hides its parent.
  const parents = new Set(tasks.map((task) => task.parentId).filter(Boolean));
  return filterTasks(tasks, filters, now, true).filter((task) => !parents.has(task.id));
}

export function filterTasks(
  notes: Note[],
  filters: TaskFilters,
  now: Date,
  checks = false,
): Note[] {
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
      const isCheck = checks && task.typeId === TYPE_CHECK;
      if ((!isCheck && task.typeId !== TYPE_TASK) || task.deletedAt) return false;
      if (!filters.showCompleted && task.fieldValues['field-closed'] === true) return false;
      if (filters.authorId && task.authorId !== filters.authorId) return false;
      if (search && !(task.title ?? '').toLocaleLowerCase('ru').includes(search)) return false;
      const due = taskDueDate(task);
      if (isCheck && due && due < today) return filters.period !== 'undated';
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

const dayFormat = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function groupTasks(tasks: Note[], now: Date) {
  const today = localDate(now);
  const tomorrow = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  function groupLabel(task: Note) {
    const due = taskDueDate(task);
    if (!due) return 'Без даты';
    if (due < today)
      return task.fieldValues['field-closed'] === true ? 'Прошедшие даты' : 'Просрочено';
    if (due === today) return 'Сегодня';
    if (due === tomorrow) return 'Завтра';
    const date = new Date(due + 'T12:00');
    return Number.isFinite(date.getTime()) ? dayFormat.format(date) : due;
  }
  const groups = new Map<string, Note[]>();
  for (const task of tasks) {
    const label = groupLabel(task);
    const group = groups.get(label);
    if (group) group.push(task);
    else groups.set(label, [task]);
  }
  return groups;
}
