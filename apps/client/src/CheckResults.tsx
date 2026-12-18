import { useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { CheckOutcome, CheckResult, Note } from '@my-notes/shared/notes';
import { outcomeLabels, recurrenceLabels } from './CheckFields';
import { localDate } from './note-time';

export function CheckActions({
  record,
  service,
  onChange,
  disabled,
}: {
  record: Note;
  service: LocalNotes;
  onChange: () => Promise<void>;
  disabled?: boolean;
}) {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  if (!record.check) return null;
  async function mark(outcome: CheckOutcome) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError('');
    try {
      await service.markCheck(record.id, record.timestamp, outcome);
      await onChange();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      running.current = false;
      setPending(false);
    }
  }
  return (
    <div className="check-actions">
      <p>
        <time dateTime={record.timestamp}>
          {new Date(record.timestamp).toLocaleString('ru-RU')}
        </time>
        {' · '}
        {recurrenceLabels[record.check.recurrence]}
      </p>
      <div>
        <button type="button" disabled={disabled || pending} onClick={() => void mark('success')}>
          {outcomeLabels.success}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={disabled || pending}
          onClick={() => void mark('failure')}
        >
          {outcomeLabels.failure}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function CheckResults({
  checks,
  onOpen,
}: {
  checks: Note[];
  onOpen?: (note: Note) => void;
}) {
  const groups = new Map<string, { note: Note; result: CheckResult }[]>();
  const results = checks
    .flatMap((note) => (note.check?.results ?? []).map((result) => ({ note, result })))
    .sort((a, b) => b.result.scheduledAt.localeCompare(a.result.scheduledAt));
  for (const entry of results) {
    const day = localDate(new Date(entry.result.scheduledAt));
    const dateResults = groups.get(day) ?? [];
    dateResults.push(entry);
    groups.set(day, dateResults);
  }
  if (!results.length)
    return <p className="record-relations-empty">Результатов проверок пока нет</p>;
  return (
    <div className="check-results">
      {[...groups].map(([day, rows]) => (
        <section key={day}>
          <h3>
            <time dateTime={day}>{day.split('-').reverse().join('.')}</time>
          </h3>
          <ul>
            {rows.map(({ note, result }) => (
              <li key={JSON.stringify([note.id, result.scheduledAt])}>
                <time dateTime={result.scheduledAt}>
                  {new Date(result.scheduledAt).toLocaleTimeString('ru-RU', { timeStyle: 'short' })}
                </time>{' '}
                {onOpen && (
                  <>
                    <a
                      className="note-reference"
                      href={`#note-${note.id}`}
                      onClick={(event) => {
                        event.preventDefault();
                        onOpen(note);
                      }}
                    >
                      {note.title}
                    </a>
                    {' · '}
                  </>
                )}
                <strong data-outcome={result.outcome}>{outcomeLabels[result.outcome]}</strong>
                <small>
                  {' · Отмечено '}
                  <time dateTime={result.markedAt}>
                    {new Date(result.markedAt).toLocaleString('ru-RU')}
                  </time>
                </small>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
