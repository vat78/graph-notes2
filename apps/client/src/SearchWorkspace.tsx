import { useMemo, useState, type ReactNode } from 'react';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { searchDocuments, searchExcerpt, searchNotes } from './note-search';
import { TitleSearch } from './TitleSearch';

const pageSize = 50;
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

function highlighted(text: string, pattern: RegExp) {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(end, match.index), <mark key={match.index}>{match[0]}</mark>);
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts;
}

export function SearchWorkspace({
  notes,
  types,
  query,
  onQueryChange,
  onOpen,
}: {
  notes: Note[];
  types: NoteType[];
  query: string;
  onQueryChange: (query: string) => void;
  onOpen: (note: Note) => void;
}) {
  const [limit, setLimit] = useState(pageSize);
  const documents = useMemo(() => searchDocuments(notes, types), [notes, types]);
  const result = useMemo(() => searchNotes(documents, query), [documents, query]);
  const typesById = useMemo(() => new Map(types.map((type) => [type.id, type])), [types]);
  return (
    <div className="search-workspace">
      <search className="search-controls" aria-label="Поиск по записям">
        <TitleSearch
          label="Поиск по заголовкам и тексту"
          query={query}
          onChange={(value) => {
            setLimit(pageSize);
            onQueryChange(value);
          }}
        />
      </search>
      {result && (
        <div className="search-results">
          <p className="hint">
            <output>
              {result.hits.length ? `Найдено записей: ${result.hits.length}` : 'Ничего не найдено'}
            </output>
          </p>
          {result.hits.length > 0 && (
            <ul className="search-list">
              {result.hits.slice(0, limit).map(({ note, title, text }) => {
                const type = typesById.get(note.typeId);
                return (
                  <li key={note.id}>
                    <button type="button" className="search-hit" onClick={() => onOpen(note)}>
                      <strong>
                        {title ? highlighted(title, result.highlight) : 'Без названия'}
                      </strong>
                      <span className="hint">
                        {type && (
                          <>
                            {type.icon} {type.name} ·{' '}
                          </>
                        )}
                        <time dateTime={note.timestamp}>
                          {dateFormat.format(new Date(note.timestamp))}
                        </time>
                      </span>
                      {text && (
                        <span>
                          {highlighted(searchExcerpt(text, result.highlight), result.highlight)}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {result.hits.length > limit && (
            <button type="button" className="secondary" onClick={() => setLimit(limit + pageSize)}>
              Показать ещё
            </button>
          )}
        </div>
      )}
    </div>
  );
}
