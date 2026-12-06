import { parseReferences, referenceTarget } from '@my-notes/shared/references';
import type { Note, NoteType } from '@my-notes/shared/notes';

export function ReferenceText({
  text,
  format,
  notes,
  types,
}: {
  text: string;
  format: Note['textFormat'];
  notes: Note[];
  types: NoteType[];
}) {
  return (
    <span className="note-text">
      {parseReferences(text, format).map((part) => {
        if (part.kind === 'text') return <span key={part.start}>{part.text}</span>;
        const target = referenceTarget(part.targetId, notes, types);
        return target ? (
          <a
            key={part.start}
            className="note-reference"
            href={`#note-${target.id}`}
            title={part.targetId}
          >
            <span aria-hidden="true">{types.find((type) => type.id === target.typeId)?.icon}</span>
            {'\u00a0'}
            {target.title}
          </a>
        ) : (
          <span key={part.start} className="broken-reference" title={part.targetId}>
            [Недоступная запись]
          </span>
        );
      })}
    </span>
  );
}
