import type { Note } from '@my-notes/shared/notes';

export function compareNotesNewestFirst(
  a: Pick<Note, 'id' | 'timestamp'>,
  b: Pick<Note, 'id' | 'timestamp'>,
) {
  return Date.parse(b.timestamp) - Date.parse(a.timestamp) || a.id.localeCompare(b.id);
}
