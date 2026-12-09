import { useLayoutEffect, useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { atMinute, calendarEntries, clockLabel, freeCalendarSlots, shiftDay } from './calendar';
import { localDate, noteTimeLabel, type NotePeriod } from './note-time';
import { NoteEditDialog } from './NoteEditDialog';
import { parseReferences, referenceTarget } from '@my-notes/shared/references';

export function CalendarWorkspace({
  notes,
  types,
  service,
  onChange,
}: {
  notes: Note[];
  types: NoteType[];
  service: LocalNotes;
  onChange: () => Promise<void>;
}) {
  const [day, setDay] = useState(() => localDate());
  const [editing, setEditing] = useState<{ note?: Note; period?: NotePeriod }>();
  const scroll = useRef<HTMLDivElement>(null);
  const entries = calendarEntries(notes, types, day);
  useLayoutEffect(() => {
    const today = day === localDate();
    const minute = today ? new Date().getHours() * 60 : 8 * 60;
    if (scroll.current) scroll.current.scrollTop = Math.max(0, minute - 60) * 1.6;
  }, [day]);
  return (
    <section className="calendar-workspace" aria-label="Календарь заметок">
      <header className="calendar-toolbar">
        <h2>Календарь</h2>
        <div className="calendar-navigation">
          <button
            type="button"
            className="secondary"
            aria-label="Предыдущий день"
            onClick={() => setDay(localDate(shiftDay(day, -1)))}
          >
            ←
          </button>
          <label>
            <span className="sr-only">Дата календаря</span>
            <input
              type="date"
              required
              value={day}
              onChange={(event) => {
                if (event.target.value) setDay(event.target.value);
              }}
            />
          </label>
          <button
            type="button"
            className="secondary"
            aria-label="Следующий день"
            onClick={() => setDay(localDate(shiftDay(day, 1)))}
          >
            →
          </button>
          <button type="button" className="secondary" onClick={() => setDay(localDate())}>
            Сегодня
          </button>
        </div>
      </header>
      <div className="calendar-scroll" ref={scroll}>
        <div className="calendar-day">
          {Array.from({ length: 48 }, (_, index) => (
            <div
              key={index}
              className={`calendar-line ${index % 2 ? '' : 'calendar-hour'}`}
              style={{ top: index * 48 }}
            >
              <span>{clockLabel(index * 30)}</span>
            </div>
          ))}
          <div className="calendar-track">
            {freeCalendarSlots(entries).map((slot) => (
              <button
                type="button"
                className="calendar-slot"
                key={slot.start}
                style={{ top: slot.start * 1.6, height: (slot.end - slot.start) * 1.6 }}
                aria-label={`Добавить заметку ${clockLabel(slot.start)}–${clockLabel(slot.end)}`}
                onClick={() =>
                  setEditing({
                    period: {
                      startedAt: atMinute(day, slot.start),
                      timestamp: atMinute(day, slot.end),
                    },
                  })
                }
              >
                <span>+ Заметка</span>
              </button>
            ))}
            {entries.map((entry) => (
              <button
                type="button"
                key={entry.note.id}
                className="calendar-note"
                style={{
                  top: Math.min(entry.top * 1.6, 2304 - 28),
                  height: Math.max(28, (entry.displayBottom - entry.top) * 1.6),
                  left: `${(entry.column / entry.columns) * 100}%`,
                  width: `${100 / entry.columns}%`,
                }}
                title={noteTimeLabel(entry.note)}
                aria-label={`Редактировать заметку: ${noteTimeLabel(entry.note)}`}
                onClick={() => setEditing({ note: entry.note })}
              >
                <span className="calendar-note-time">
                  {clockLabel(entry.top)}
                  {entry.note.startedAt ? `–${clockLabel(entry.bottom)}` : ' · без начала'}
                </span>
                <span className="calendar-note-text">
                  {parseReferences(entry.note.text || 'Пустая заметка', entry.note.textFormat)
                    .map((part) =>
                      part.kind === 'text'
                        ? part.text
                        : (referenceTarget(part.targetId, notes, types)?.title ??
                          '[Недоступная запись]'),
                    )
                    .join('')}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      {editing && (
        <NoteEditDialog
          note={editing.note}
          initialPeriod={editing.period}
          notes={notes}
          types={types}
          service={service}
          onRefresh={onChange}
          onCancel={() => setEditing(undefined)}
          onSaved={async () => {
            await onChange();
            setEditing(undefined);
          }}
        />
      )}
    </section>
  );
}
