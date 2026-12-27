import { useEffect, useMemo, useState } from 'react';
import type { Note } from '@my-notes/shared/notes';
import { groupTasks, selectTasks, type TaskFilters, type TaskPeriod } from './task-list';
import { projectTree } from './project-tree';
import { ProjectTree } from './ProjectTree';
import { TaskRow } from './TaskRow';
import { TaskIcon } from './TaskIcon';
import { TitleSearch } from './TitleSearch';
import { readViewPreference, saveViewPreference } from './view-preferences';
import { projectColors } from './project-colors';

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
  onCreateTask,
  expanded,
  onToggle,
}: {
  notes: Note[];
  selectedId?: string;
  onSelect: (id: string) => void;
  tree?: boolean;
  onCreateTask: () => void;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const filtersKey = tree ? 'projectListFilters' : 'taskListFilters';
  const [filters, setFilters] = useState<TaskFilters>(() => {
    const stored = readViewPreference(filtersKey);
    const period =
      typeof stored.period === 'string' && Object.hasOwn(periodLabels, stored.period)
        ? (stored.period as TaskPeriod)
        : 'week';
    return {
      period: tree ? 'all' : period,
      showCompleted: stored.showCompleted === true,
      query: typeof stored.query === 'string' ? stored.query : '',
    };
  });
  const { period, showCompleted, query = '' } = filters;
  const colors = useMemo(() => projectColors(notes), [notes]);
  useEffect(() => saveViewPreference(filtersKey, filters), [filtersKey, filters]);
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
  const filtering = !!query.trim();
  const tasks = tree ? [] : selectTasks(notes, filters, now);
  const parents = useMemo(
    () => new Map(notes.filter((note) => !note.deletedAt).map((note) => [note.id, note.title])),
    [notes],
  );
  const groups = groupTasks(tasks, now);
  const branches = tree ? projectTree(notes, filters, now) : [];
  return (
    <>
      <fieldset className="task-filters" aria-label={tree ? 'Фильтры проектов' : 'Фильтры задач'}>
        <div className="task-search">
          <TitleSearch
            label="Поиск по названию"
            query={query}
            onChange={(query) => setFilters({ ...filters, query })}
          />
        </div>
        {!tree && (
          <label className="task-filter" title="По дате">
            <TaskIcon kind="calendar" />
            <span>{periodLabels[period]}</span>
            <TaskIcon kind="down" />
            <select
              aria-label="По дате"
              value={period}
              onChange={(event) =>
                setFilters({ ...filters, period: event.target.value as TaskPeriod })
              }
            >
              <option value="today">Сегодня</option>
              <option value="week">На этой неделе</option>
              <option value="month">В этом месяце</option>
              <option value="undated">Без даты</option>
              <option value="all">Все</option>
            </select>
          </label>
        )}
        <button
          type="button"
          className="task-completed-filter"
          aria-label="Показывать завершённые"
          title="Показывать завершённые"
          aria-pressed={showCompleted}
          onClick={() => setFilters({ ...filters, showCompleted: !showCompleted })}
        >
          <TaskIcon kind="done" />
        </button>
        <button
          type="button"
          className="task-completed-filter task-add"
          aria-label={tree ? 'Добавить проект' : 'Добавить задачу'}
          title={tree ? 'Добавить проект' : 'Добавить задачу'}
          onClick={onCreateTask}
        >
          <TaskIcon kind="add" />
          <span>Создать</span>
        </button>
      </fieldset>
      {branches.length ? (
        <ProjectTree
          branches={branches}
          selectedId={selectedId}
          onSelect={onSelect}
          expanded={expanded}
          filtering={filtering}
          onToggle={onToggle}
        />
      ) : tasks.length ? (
        Array.from(groups, ([label, items]) => (
          <section key={label} className="task-group">
            <h2 data-overdue={label === 'Просрочено'}>
              {label} <span>{items.length}</span>
            </h2>
            <ul className="task-list">
              {items.map((task) => (
                <li
                  key={task.id}
                  className={
                    task.fieldValues['field-closed'] === true ? 'task-completed' : undefined
                  }
                >
                  <TaskRow
                    task={task}
                    selectedId={selectedId}
                    onSelect={onSelect}
                    color={colors.get(task.id)}
                    parentTitle={task.parentId ? parents.get(task.parentId) : undefined}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <output className="task-empty">
          {filtering ? 'Ничего не найдено' : 'Нет задач по выбранным фильтрам.'}
        </output>
      )}
    </>
  );
}
