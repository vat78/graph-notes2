import { useId, useState } from 'react';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { directories, directoryTree, type DirectoryView, type RecordBranch } from './directories';
import { TaskIcon } from './TaskIcon';

export function DirectoryList({
  view,
  notes,
  types,
  selectedId,
  onSelect,
  expanded,
  onToggle,
  onCreate,
}: {
  view: DirectoryView;
  notes: Note[];
  types: NoteType[];
  selectedId?: string;
  onSelect: (id: string) => void;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onCreate: () => void;
}) {
  const [query, setQuery] = useState('');
  const prefix = useId();
  const config = directories[view];
  const typeIds = config.typeIds.filter((id) =>
    types.some((type) => type.id === id && !type.deletedAt),
  );
  const branches = directoryTree(notes, typeIds, config.hierarchical, query);
  const filtering = !!query.trim();
  function renderBranches(items: RecordBranch[], id?: string) {
    return (
      <ul
        className={config.hierarchical ? 'project-tree directory-tree' : 'task-list directory-list'}
        id={id}
        aria-label={id ? undefined : config.label}
      >
        {items.map(({ note, children }) => {
          const open = filtering || expanded.has(note.id);
          const childId = `${prefix}-${note.id}`;
          return (
            <li key={note.id}>
              <div className={config.hierarchical ? 'project-row' : undefined}>
                {config.hierarchical &&
                  (children.length ? (
                    <button
                      type="button"
                      className="project-toggle"
                      aria-label={`${open ? 'Свернуть' : 'Раскрыть'}: ${note.title}`}
                      aria-expanded={open}
                      aria-controls={open ? childId : undefined}
                      disabled={filtering}
                      onClick={() => onToggle(note.id)}
                    >
                      <TaskIcon kind="down" />
                    </button>
                  ) : (
                    <span className="project-leaf" aria-hidden="true">
                      {types.find((type) => type.id === note.typeId)?.icon}
                    </span>
                  ))}
                <button
                  type="button"
                  className={`task-row directory-record${config.hierarchical ? ' project-task' : ''}`}
                  aria-current={selectedId === note.id ? 'true' : undefined}
                  onClick={() => onSelect(note.id)}
                >
                  {!config.hierarchical && (
                    <span className="task-avatar" aria-hidden="true">
                      {types.find((type) => type.id === note.typeId)?.icon}
                    </span>
                  )}
                  <span className="task-title">{note.title}</span>
                </button>
              </div>
              {open && children.length > 0 && renderBranches(children, childId)}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <>
      <div className="directory-filters">
        <label>
          <span className="sr-only">{config.searchLabel}</span>
          <input
            type="search"
            placeholder={config.searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {query && (
          <button
            type="button"
            className="task-icon-button"
            aria-label="Сбросить поиск"
            onClick={() => setQuery('')}
          >
            ×
          </button>
        )}
        <button
          type="button"
          className="task-icon-button directory-add"
          aria-label={config.createLabel}
          title={config.createLabel}
          disabled={!typeIds.length}
          onClick={onCreate}
        >
          <TaskIcon kind="add" />
        </button>
      </div>
      {branches.length ? (
        renderBranches(branches)
      ) : (
        <output className="task-empty directory-empty">
          {filtering ? 'Ничего не найдено' : 'Записей пока нет'}
        </output>
      )}
    </>
  );
}
