import { RecordTypeIcon } from './RecordTypeIcon';
import type { Note, NoteType } from '@my-notes/shared/notes';

export function RecordLinks({
  items,
  label,
  empty = 'Объектов пока нет',
  types,
  onOpen,
}: {
  items: Note[];
  label: string;
  empty?: string;
  types: NoteType[];
  onOpen: (note: Note) => void;
}) {
  return items.length ? (
    <ul className="record-relations-list" aria-label={label}>
      {items.map((note) => (
        <li key={note.id}>
          <a
            className="note-reference"
            href={`#note-${note.id}`}
            onClick={(event) => {
              event.preventDefault();
              onOpen(note);
            }}
          >
            <RecordTypeIcon type={types.find((type) => type.id === note.typeId)} />
            {note.title ?? 'Без названия'}
          </a>
        </li>
      ))}
    </ul>
  ) : (
    <p className="record-relations-empty">{empty}</p>
  );
}
