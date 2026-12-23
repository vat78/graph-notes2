import { RecordTypeIcon } from './RecordTypeIcon';
import { parseReferences, referenceTarget, type TextPart } from '@my-notes/shared/references';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { Capacitor } from '@capacitor/core';
import { httpLinks } from './http-links';

function HttpText({ text }: { text: string }) {
  const links = httpLinks(text);
  const parts = links.map(({ start, url }, index) => {
    const prefix = text.slice(links[index - 1]?.end ?? 0, start);
    return (
      <span key={start}>
        {prefix}
        <a
          className="external-link"
          href={url}
          target={Capacitor.getPlatform() === 'android' ? '_self' : '_blank'}
          rel="noopener noreferrer"
        >
          {url}
        </a>
      </span>
    );
  });
  return (
    <>
      {parts}
      {text.slice(links.at(-1)?.end ?? 0)}
    </>
  );
}

export function ReferenceText({
  text,
  format,
  parts = parseReferences(text, format),
  notes,
  types,
  onNavigate,
}: {
  text: string;
  format: Note['textFormat'];
  parts?: TextPart[];
  notes: Note[];
  types: NoteType[];
  onNavigate?: (note: Note) => void;
}) {
  return (
    <span className="note-text">
      {parts.map((part) => {
        if (part.kind === 'text') return <HttpText key={part.start} text={part.text} />;
        const target = referenceTarget(part.targetId, notes, types);
        return target ? (
          <a
            key={part.start}
            className="note-reference"
            href={`#note-${target.id}`}
            title={part.targetId}
            onClick={
              onNavigate
                ? (event) => {
                    event.preventDefault();
                    onNavigate(target);
                  }
                : undefined
            }
          >
            <RecordTypeIcon type={types.find((type) => type.id === target.typeId)} />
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
