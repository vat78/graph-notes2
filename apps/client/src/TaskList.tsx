import { useEffect, useState } from 'react';
import { TYPE_USER } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { selectTasks, type TaskPeriod } from './task-list';
import { projectTree } from './project-tree';
import { ProjectTree } from './ProjectTree';
import { TaskRow } from './TaskRow';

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
  tree = false,
  onCreateProject,
  expanded,
  onToggle,
}: {
  notes: Note[];
  selectedId?: string;
  onSelect: (id: string) => void;
  tree?: boolean;
  onCreateProject?: () => void;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const [period, setPeriod] = useState<TaskPeriod>(tree ? 'all' : 'week');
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
  const filters = { period: tree ? ('all' as const) : period, showCompleted, authorId };
  const tasks = selectTasks(notes, filters, now);
  const branches = tree ? projectTree(notes, filters, now) : [];
  const authorLabel = authors.find((author) => author.id === authorId)?.title ?? 'Все авторы';
  return (
    <>
      <fieldset className="task-filters" aria-label="Фильтры задач">
        {!tree && (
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
        )}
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
        {tree && (
          <button
            type="button"
            className="task-completed-filter project-add"
            aria-label="Добавить проект"
            title="Добавить проект"
            onClick={onCreateProject}
          >
            <TaskIcon kind="add" />
          </button>
        )}
      </fieldset>
      {tree ? (
        branches.length ? (
          <ProjectTree
            branches={branches}
            selectedId={selectedId}
            onSelect={onSelect}
            expanded={expanded}
            onToggle={onToggle}
          />
        ) : (
          <p className="task-empty">Нет задач по выбранным фильтрам.</p>
        )
      ) : tasks.length ? (
        <ul className="task-list">
          {tasks.map((task) => (
            <li
              key={task.id}
              className={task.fieldValues['field-closed'] === true ? 'task-completed' : undefined}
            >
              <TaskRow task={task} selectedId={selectedId} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="task-empty">Нет задач по выбранным фильтрам.</p>
      )}
    </>
  );
}
