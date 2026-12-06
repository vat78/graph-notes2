import { useEffect, useState } from 'react';
import { TYPE_USER } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { selectTasks, taskDueDate, type TaskPeriod } from './task-list';

import { TaskIcon } from './TaskIcon';

const periodLabels: Record<TaskPeriod, string> = {
  today: 'Сегодня',
  week: 'Эта неделя',
  month: 'Этот месяц',
  undated: 'Без даты',
  all: 'Все даты',
};

export function TaskList({
  notes,
  selectedId,
  onSelect,
}: {
  notes: Note[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const [period, setPeriod] = useState<TaskPeriod>('week');
  const [showCompleted, setShowCompleted] = useState(false);
  const [authorId, setAuthorId] = useState('');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current);
      const midnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - current.getTime());
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const authors = notes
    .filter((note) => note.typeId === TYPE_USER && !note.deletedAt)
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'ru'));
  const tasks = selectTasks(notes, { period, showCompleted, authorId }, now);
  const authorLabel = authors.find((author) => author.id === authorId)?.title ?? 'Все авторы';
  return (
    <>
      <fieldset className="task-filters" aria-label="Фильтры задач">
        <label className="task-filter" title="По дате">
          <TaskIcon kind="calendar" />
          <span>{periodLabels[period]}</span>
          <TaskIcon kind="down" />
          <select
            aria-label="По дате"
            value={period}
            onChange={(event) => setPeriod(event.target.value as TaskPeriod)}
          >
            <option value="today">Сегодня</option>
            <option value="week">На этой неделе</option>
            <option value="month">В этом месяце</option>
            <option value="undated">Без даты</option>
            <option value="all">Все</option>
          </select>
        </label>
        <label
          className="task-filter"
          title={`По автору: ${authorLabel}`}
          data-active={authorId !== ''}
        >
          <TaskIcon kind="author" />
          <span>{authorLabel}</span>
          <TaskIcon kind="down" />
          <select
            aria-label="По автору"
            value={authorId}
            onChange={(event) => setAuthorId(event.target.value)}
          >
            <option value="">Все</option>
            {authors.map((author) => (
              <option key={author.id} value={author.id}>
                {author.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="task-completed-filter"
          aria-label="Показывать завершённые"
          title="Показывать завершённые"
          aria-pressed={showCompleted}
          onClick={() => setShowCompleted(!showCompleted)}
        >
          <TaskIcon kind="done" />
        </button>
      </fieldset>
      {tasks.length ? (
        <ul className="task-list">
          {tasks.map((task) => {
            const due = taskDueDate(task);
            const completed = task.fieldValues['field-closed'] === true;
            return (
              <li key={task.id} className={completed ? 'task-completed' : undefined}>
                <button
                  type="button"
                  className="task-row"
                  aria-current={selectedId === task.id ? 'true' : undefined}
                  onClick={() => onSelect(task.id)}
                >
                  <span className="task-avatar" aria-hidden="true">
                    <TaskIcon kind={completed ? 'done' : 'task'} />
                  </span>
                  <span className="task-title">{task.title}</span>
                  <span className="task-date">
                    {due ? (
                      <time dateTime={due}>{due.split('-').reverse().join('.')}</time>
                    ) : (
                      'Без даты'
                    )}
                  </span>
                  {completed && <span className="sr-only">Завершена</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="task-empty">Нет задач по выбранным фильтрам.</p>
      )}
    </>
  );
}
