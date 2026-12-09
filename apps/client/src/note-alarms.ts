import { TYPE_NOTE } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';

export function noteAlarms(notes: Note[]) {
  return notes.flatMap((note) => {
    const startsAt = Date.parse(note.startedAt ?? '');
    if (note.typeId !== TYPE_NOTE || note.deletedAt || !Number.isFinite(startsAt)) return [];
    return [{ id: note.id, startsAt, title: note.title || note.text.slice(0, 240) || 'Заметка' }];
  });
}
