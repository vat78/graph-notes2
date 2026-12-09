import { useId } from 'react';
import { durationLabel, localDateTime, type NotePeriod } from './note-time';

export function NoteTimeFields({
  value,
  onChange,
  disabled = false,
}: {
  value: NotePeriod;
  onChange: (value: NotePeriod) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const valid =
    Number.isFinite(Date.parse(value.startedAt)) &&
    Number.isFinite(Date.parse(value.timestamp)) &&
    Date.parse(value.startedAt) <= Date.parse(value.timestamp);
  return (
    <fieldset className="note-time-fields" disabled={disabled}>
      <legend>Промежуток времени</legend>
      <label htmlFor={`${id}-start`}>
        Начало
        <input
          id={`${id}-start`}
          type="datetime-local"
          step="1"
          required
          value={localDateTime(value.startedAt)}
          onChange={(event) => {
            const date = new Date(event.target.value);
            onChange({
              ...value,
              startedAt: Number.isFinite(date.getTime()) ? date.toISOString() : '',
            });
          }}
        />
      </label>
      <label htmlFor={`${id}-end`}>
        Завершение
        <input
          id={`${id}-end`}
          type="datetime-local"
          step="1"
          required
          value={localDateTime(value.timestamp)}
          onChange={(event) => {
            const date = new Date(event.target.value);
            onChange({
              ...value,
              timestamp: Number.isFinite(date.getTime()) ? date.toISOString() : '',
            });
          }}
        />
      </label>
      <p className="hint" role={valid ? undefined : 'alert'}>
        {valid
          ? `Длительность: ${durationLabel(value.startedAt, value.timestamp)}`
          : 'Начало должно быть не позже завершения.'}
      </p>
    </fieldset>
  );
}
