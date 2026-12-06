import type { Note } from '@my-notes/shared/notes';
import { taskDueDate } from './task-list';
import { TaskIcon } from './TaskIcon';

export function TaskRow({
  task,
  selectedId,
  onSelect,
  tree = false,
}: {
  task: Note;
  selectedId?: string;
  onSelect: (id: string) => void;
  tree?: boolean;
}) {
  const due = taskDueDate(task);
  const completed = task.fieldValues['field-closed'] === true;
  return (
    <button
      type="button"
      className={tree ? 'task-row project-task' : 'task-row'}
      aria-current={selectedId === task.id ? 'true' : undefined}
      onClick={() => onSelect(task.id)}
    >
      {!tree && (
        <span className="task-avatar" aria-hidden="true">
          <TaskIcon kind={completed ? 'done' : 'task'} />
        </span>
      )}
      <span className="task-title">{task.title}</span>
      <span className="task-date">
        {due ? <time dateTime={due}>{due.split('-').reverse().join('.')}</time> : 'Без даты'}
      </span>
      {completed && <span className="sr-only">Завершена</span>}
    </button>
  );
}
