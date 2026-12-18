import type { CheckOutcome, Note, NoteType } from '@my-notes/shared/notes';
import { TYPE_CHECK, TYPE_TECHNICAL } from '@my-notes/shared/local-notes';

export function shiftDay(day: string, amount: number): Date {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return date;
}
function minuteOfDay(time: number, day: string): number {
  const date = new Date(time);
  const start = new Date(`${day}T00:00:00`).getTime();
  const end = shiftDay(day, 1);
  end.setHours(0, 0, 0, 0);
  if (time <= start) return 0;
  if (time >= end.getTime()) return 1440;
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}
export function calendarEntries(notes: Note[], types: NoteType[], day: string) {
  const from = new Date(`${day}T00:00:00`).getTime();
  const untilDate = shiftDay(day, 1);
  untilDate.setHours(0, 0, 0, 0);
  const until = untilDate.getTime();
  const entries = notes
    .filter(
      (note) =>
        !note.deletedAt &&
        note.typeId !== TYPE_TECHNICAL &&
        types.some(
          (type) =>
            type.id === note.typeId &&
            !type.deletedAt &&
            (!type.referenceable || type.id === TYPE_CHECK),
        ),
    )
    .flatMap((note) => [
      { note, timestamp: note.timestamp, outcome: undefined as CheckOutcome | undefined },
      ...(note.check?.results ?? []).map((result) => ({
        note,
        timestamp: result.scheduledAt,
        outcome: result.outcome,
      })),
    ])
    .flatMap(({ note, timestamp, outcome }) => {
      const start = Date.parse(note.startedAt ?? timestamp);
      const end = Date.parse(timestamp);
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end < start ||
        start >= until ||
        (end <= from && start !== end) ||
        end < from
      )
        return [];
      const top = minuteOfDay(start, day);
      const bottom = minuteOfDay(end, day);
      return [
        {
          note,
          timestamp,
          outcome,
          top,
          bottom,
          displayBottom: Math.min(1440, Math.max(bottom, top + 16)),
          column: 0,
          columns: 1,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.top - b.top ||
        b.bottom - a.bottom ||
        a.note.id.localeCompare(b.note.id) ||
        a.timestamp.localeCompare(b.timestamp),
    );
  // Allocate lanes to every connected group of overlapping visible blocks.
  let group: typeof entries = [];
  let groupEnd = -1;
  function finishGroup() {
    const ends: number[] = [];
    for (const entry of group) {
      let lane = ends.findIndex((end) => end <= entry.top);
      if (lane === -1) lane = ends.length;
      ends[lane] = entry.displayBottom;
      entry.column = lane;
    }
    for (const entry of group) entry.columns = ends.length;
  }
  for (const entry of entries) {
    if (entry.top >= groupEnd) {
      finishGroup();
      group = [];
    }
    group.push(entry);
    groupEnd = Math.max(groupEnd, entry.displayBottom);
  }
  finishGroup();
  return entries;
}

export function freeCalendarSlots(entries: ReturnType<typeof calendarEntries>) {
  const slots: { start: number; end: number }[] = [];
  for (let minute = 0; minute < 1440; minute += 30) {
    let cursor = minute;
    for (const entry of entries) {
      if (entry.bottom <= cursor || entry.top >= minute + 30) continue;
      if (entry.top > cursor) slots.push({ start: cursor, end: entry.top });
      cursor = Math.max(cursor, entry.bottom);
    }
    if (cursor < minute + 30) slots.push({ start: cursor, end: minute + 30 });
  }
  return slots;
}
export function atMinute(day: string, minute: number): string {
  const date = new Date(`${day}T00:00:00`);
  date.setMinutes(Math.floor(minute), Math.round((minute % 1) * 60), 0);
  return date.toISOString();
}
export function clockLabel(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`;
}
