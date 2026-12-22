import type { Note } from '@my-notes/shared/notes';
import { taskDueDate } from './task-list';
import { TaskIcon } from './TaskIcon';
import { TYPE_CHECK } from '@my-notes/shared/local-notes';
import { backgroundInk } from './project-colors';

export function TaskRow({
  task,
  selectedId,
  onSelect,
  tree = false,
  color,
}: {
  task: Note;
  selectedId?: string;
  onSelect: (id: string) => void;
  tree?: boolean;
  color?: string;
}) {
  const due = taskDueDate(task);
  const completed = task.fieldValues['field-closed'] === true;
  const isCheck = task.typeId === TYPE_CHECK;
  return (
    <button
      type="button"
      className={tree ? 'task-row project-task' : 'task-row'}
      aria-current={selectedId === task.id ? 'true' : undefined}
      onClick={() => onSelect(task.id)}
    >
      {!tree && (
        <span
          className="task-avatar"
          style={color ? { backgroundColor: color, color: backgroundInk(color) } : undefined}
          aria-hidden="true"
        >
          <TaskIcon kind={isCheck ? 'check' : completed ? 'done' : 'task'} />
        </span>
      )}
      <span className="task-title">{task.title}</span>
      <span className="task-date">
        {isCheck ? (
          <time dateTime={task.timestamp}>
            {new Date(task.timestamp).toLocaleString('ru-RU', {
              dateStyle: 'short',
              timeStyle: 'short',
            })}
          </time>
        ) : due ? (
          <time dateTime={due}>{due.split('-').reverse().join('.')}</time>
        ) : (
          'Без даты'
        )}
      </span>
      {completed && <span className="sr-only">Завершена</span>}
    </button>
  );
}
