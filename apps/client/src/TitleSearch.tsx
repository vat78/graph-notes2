import { TaskIcon } from './TaskIcon';

export function TitleSearch({
  label,
  query,
  onChange,
}: {
  label: string;
  query: string;
  onChange: (query: string) => void;
}) {
  return (
    <>
      <label className="title-search">
        <TaskIcon kind="search" />
        <span className="sr-only">{label}</span>
        <input
          type="search"
          placeholder={label}
          value={query}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {query && (
        <button
          type="button"
          className="task-icon-button"
          aria-label="Сбросить поиск"
          onClick={() => onChange('')}
        >
          ×
        </button>
      )}
    </>
  );
}
