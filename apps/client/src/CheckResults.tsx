import { useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { CheckOutcome, CheckResult, Note } from '@my-notes/shared/notes';
import { outcomeLabels, recurrenceLabels } from './CheckFields';
import { TaskIcon } from './TaskIcon';

const dateTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const fullTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
const labels = { success: 'Выполнено', failure: 'Не выполнено' } as const;
function OutcomeIcon({ outcome }: { outcome: CheckOutcome }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={outcome === 'success' ? 'M5 12.5 10 17 19 7' : 'M6 6l12 12M18 6 6 18'} />
    </svg>
  );
}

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
      <p className="check-schedule">
        <time dateTime={record.timestamp} title={fullTime.format(new Date(record.timestamp))}>
          <TaskIcon kind="calendar" />
          {dateTime.format(new Date(record.timestamp))}
        </time>
        <span>{recurrenceLabels[record.check.recurrence]}</span>
      </p>
      <div className="check-buttons">
        {(['success', 'failure'] as const).map((outcome) => (
          <button
            type="button"
            key={outcome}
            data-outcome={outcome}
            disabled={disabled || pending}
            onClick={() => void mark(outcome)}
          >
            <OutcomeIcon outcome={outcome} />
            {labels[outcome]}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type Entry = { note: Note; result: CheckResult };

function CheckJournal({ entries, onOpen }: { entries: Entry[]; onOpen?: (note: Note) => void }) {
  return (
    <ol className="check-journal">
      {entries.map(({ note, result }) => (
        <li key={JSON.stringify([note.id, result.scheduledAt])} data-outcome={result.outcome}>
          <OutcomeIcon outcome={result.outcome} />
          <div>
            {onOpen && (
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
            )}
            <div>
              <strong>{outcomeLabels[result.outcome]}</strong> ·{' '}
              <time dateTime={result.scheduledAt}>
                {dateTime.format(new Date(result.scheduledAt))}
              </time>
            </div>
            <small>
              Отмечено{' '}
              <time dateTime={result.markedAt}>{fullTime.format(new Date(result.markedAt))}</time>
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}

const pageSize = 28;
function CheckSequence({ entries }: { entries: Entry[] }) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string>();
  const index = Math.max(
    0,
    entries.findIndex(({ result }) => result.scheduledAt === selected),
  );
  const start = Math.floor(index / pageSize) * pageSize;
  const page = entries.slice(start, start + pageSize).reverse();
  const count = page.filter(({ result }) => result.outcome === 'success').length;
  const current = entries[index].result;
  return (
    <>
      <div className="check-sequence">
        <div className="check-sequence-header">
          <h3>
            {entries.length > pageSize
              ? `Отметки ${entries.length - start - page.length + 1}–${entries.length - start} из ${entries.length}`
              : 'Отметки'}
          </h3>
          {entries.length > pageSize && (
            <div>
              <button
                type="button"
                aria-label="Более ранние отметки"
                disabled={start + pageSize >= entries.length}
                onClick={() => setSelected(entries[start + pageSize].result.scheduledAt)}
              >
                <TaskIcon kind="back" />
              </button>
              <button
                type="button"
                aria-label="Более поздние отметки"
                disabled={!start}
                onClick={() => setSelected(entries[start - pageSize].result.scheduledAt)}
              >
                <TaskIcon kind="back" />
              </button>
            </div>
          )}
        </div>
        <div className="check-legend">
          <span data-outcome="success">
            <OutcomeIcon outcome="success" />
            {count} выполнено
          </span>
          <span data-outcome="failure">
            <OutcomeIcon outcome="failure" />
            {page.length - count} не выполнено
          </span>
        </div>
        <fieldset className="check-tiles" aria-label="Отметки по порядку от ранних к поздним">
          {page.map(({ result }) => {
            const label =
              fullTime.format(new Date(result.scheduledAt)) + ' · ' + labels[result.outcome];
            return (
              <button
                key={result.scheduledAt}
                type="button"
                data-outcome={result.outcome}
                aria-label={label}
                title={label}
                aria-pressed={result.scheduledAt === current.scheduledAt}
                onClick={() => setSelected(result.scheduledAt)}
              >
                <OutcomeIcon outcome={result.outcome} />
              </button>
            );
          })}
        </fieldset>
        <div className="check-selected" aria-live="polite" data-outcome={current.outcome}>
          <strong>
            <OutcomeIcon outcome={current.outcome} />
            {labels[current.outcome]}
          </strong>
          <div>
            Срок{' '}
            <time dateTime={current.scheduledAt}>
              {fullTime.format(new Date(current.scheduledAt))}
            </time>
          </div>
          <div>
            Отмечено{' '}
            <time dateTime={current.markedAt}>{fullTime.format(new Date(current.markedAt))}</time>
          </div>
        </div>
      </div>
      <details
        className="check-archive"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>Весь журнал · {entries.length}</summary>
        {expanded && <CheckJournal entries={entries} />}
      </details>
    </>
  );
}

export function CheckResults({
  checks,
  onOpen,
}: {
  checks: Note[];
  onOpen?: (note: Note) => void;
}) {
  const entries = checks
    .flatMap((note) => (note.check?.results ?? []).map((result) => ({ note, result })))
    .sort((a, b) => b.result.scheduledAt.localeCompare(a.result.scheduledAt));
  if (!entries.length)
    return <p className="record-relations-empty">Результатов проверок пока нет</p>;
  if (onOpen) return <CheckJournal entries={entries} onOpen={onOpen} />;
  return <CheckSequence key={entries[0].result.scheduledAt} entries={entries} />;
}
