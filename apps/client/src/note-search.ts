import { TYPE_TECHNICAL } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { parseReferences } from '@my-notes/shared/references';
import { compareNotesNewestFirst } from './note-order';

function searchText(text: string) {
  return text.normalize().replace(/\s+/gu, ' ').trim();
}

export function searchDocuments(notes: Note[], types: NoteType[]) {
  const visible = notes.filter((note) => !note.deletedAt && note.typeId !== TYPE_TECHNICAL);
  const referenceable = new Set(
    types.filter((type) => type.referenceable && !type.deletedAt).map((type) => type.id),
  );
  const titles = new Map(
    visible.filter((note) => referenceable.has(note.typeId)).map((note) => [note.id, note.title]),
  );
  return visible.map((note) => ({
    note,
    title: searchText(note.title ?? ''),
    text: searchText(
      note.text.includes('[[')
        ? parseReferences(note.text, note.textFormat)
            .map((part) =>
              part.kind === 'reference' ? (titles.get(part.targetId) ?? ' ') : part.text,
            )
            .join('')
        : note.text,
    ),
  }));
}

export function searchNotes(documents: ReturnType<typeof searchDocuments>, query: string) {
  const terms = searchText(query).toLowerCase().replaceAll('ё', 'е').split(' ').filter(Boolean);
  const patterns = [...new Set(terms)]
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('е', '[её]'));
  if (!patterns.length) return undefined;

  const matchers = patterns.map((pattern) => new RegExp(pattern, 'iu'));
  const hits = [];
  for (const document of documents) {
    const inTitle = matchers.filter((matcher) => matcher.test(document.title));
    if (matchers.every((matcher) => inTitle.includes(matcher) || matcher.test(document.text)))
      hits.push({ ...document, rank: inTitle.length });
  }
  hits.sort((a, b) => b.rank - a.rank || compareNotesNewestFirst(a.note, b.note));
  return { hits, highlight: new RegExp(patterns.join('|'), 'giu') };
}

export function searchExcerpt(text: string, highlight: RegExp) {
  const match = text.matchAll(highlight).next().value;
  const start = Math.max(0, (match?.index ?? 0) - 48);
  const end = Math.min(
    text.length,
    Math.max(start + 160, (match?.index ?? 0) + (match?.[0].length ?? 0)),
  );
  // Move cut points off the second half of a surrogate pair.
  const boundary = (index: number) => index - Number(/[\uDC00-\uDFFF]/.test(text[index] ?? ''));
  return `${start > 0 ? '…' : ''}${text.slice(boundary(start), boundary(end)).trim()}${end < text.length ? '…' : ''}`;
}
