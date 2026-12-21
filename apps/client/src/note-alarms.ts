import { TYPE_CHECK, TYPE_NOTE } from '@my-notes/shared/local-notes';
import { parseReferences } from '@my-notes/shared/references';
import type { Note } from '@my-notes/shared/notes';

// The alarm label is rendered by Android without access to the notes graph,
// so wikilinks are resolved to their target titles before leaving the client.
function resolveReferences(
  text: string,
  format: Note['textFormat'],
  titles: ReadonlyMap<string, string>,
) {
  return parseReferences(text, format)
    .map((part) =>
      part.kind === 'text' ? part.text : (titles.get(part.targetId) ?? '[Недоступная запись]'),
    )
    .join('');
}

export function noteAlarms(notes: Note[]) {
  const titles = new Map(
    notes.filter((note) => !note.deletedAt).map((note) => [note.id, note.title || 'Запись']),
  );
  return notes.flatMap((note) => {
    const startsAt = Date.parse(
      note.typeId === TYPE_CHECK ? note.timestamp : (note.startedAt ?? ''),
    );
    if (
      (note.typeId !== TYPE_NOTE && note.typeId !== TYPE_CHECK) ||
      note.deletedAt ||
      !Number.isFinite(startsAt)
    )
      return [];
    if (note.typeId === TYPE_CHECK) {
      const check = note.check;
      if (!check || check.notificationsEnabled === false) return [];
      const day = new Intl.DateTimeFormat('en-GB', {
        timeZone: check.timeZone,
        dateStyle: 'short',
      });
      const scheduledDay = day.format(startsAt);
      if (
        check.results.some(
          (result) =>
            day.format(Date.parse(result.scheduledAt)) === scheduledDay ||
            day.format(Date.parse(result.markedAt)) === scheduledDay,
        )
      )
        return [];
    }
    const source = note.title || resolveReferences(note.text, note.textFormat, titles);
    return [{ id: note.id, startsAt, title: source.slice(0, 240) || 'Заметка' }];
  });
}
