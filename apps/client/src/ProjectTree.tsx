import { useId } from 'react';
import type { TaskBranch } from './project-tree';
import { TaskIcon } from './TaskIcon';
import { TaskRow } from './TaskRow';

export function ProjectTree({
  branches,
  selectedId,
  onSelect,
  expanded,
  filtering,
  onToggle,
}: {
  branches: TaskBranch[];
  selectedId?: string;
  onSelect: (id: string) => void;
  expanded: ReadonlySet<string>;
  filtering: boolean;
  onToggle: (id: string) => void;
}) {
  const prefix = useId();
  function renderBranches(items: TaskBranch[], id?: string) {
    return (
      <ul className="project-tree" id={id} aria-label={id ? undefined : 'Дерево задач'}>
        {items.map(({ task, children }) => {
          const open = filtering || expanded.has(task.id);
          const childId = `${prefix}-${task.id}`;
          return (
            <li key={task.id}>
              <div
                className={`project-row${task.fieldValues['field-closed'] === true ? ' task-completed' : ''}`}
              >
                {children.length ? (
                  <button
                    type="button"
                    className="project-toggle"
                    aria-label={`${open ? 'Свернуть' : 'Раскрыть'} подзадачи: ${task.title}`}
                    aria-expanded={open}
                    aria-controls={open ? childId : undefined}
                    disabled={filtering}
                    onClick={() => onToggle(task.id)}
                  >
                    <TaskIcon kind="down" />
                  </button>
                ) : (
                  <span className="project-leaf" aria-hidden="true">
                    <TaskIcon kind={task.fieldValues['field-closed'] === true ? 'done' : 'task'} />
                  </span>
                )}
                <TaskRow task={task} selectedId={selectedId} onSelect={onSelect} tree />
              </div>
              {open && children.length > 0 && renderBranches(children, childId)}
            </li>
          );
        })}
      </ul>
    );
  }
  return renderBranches(branches);
}
