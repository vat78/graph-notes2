import type { CheckOutcome, CheckRecurrence, Note } from '@my-notes/shared/notes';
import { localDateTime } from './note-time';

export const recurrenceLabels: Record<CheckRecurrence, string> = {
  daily: 'Ежедневно',
  weekly: 'Еженедельно',
  monthly: 'Ежемесячно',
  yearly: 'Ежегодно',
};
export const outcomeLabels: Record<CheckOutcome, string> = {
  success: 'Успешно',
  failure: 'Неуспешно',
};

export function checkDraft(note?: Note) {
  return {
    timestamp: note?.timestamp ?? new Date().toISOString(),
    checkNotificationsEnabled: note?.check?.notificationsEnabled ?? true,
    checkSchedule: {
      recurrence: note?.check?.recurrence ?? ('daily' as const),
      timeZone: note?.check?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  };
}

export function CheckFields({
  value,
  onChange,
}: {
  value: ReturnType<typeof checkDraft>;
  onChange: (value: ReturnType<typeof checkDraft>) => void;
}) {
  return (
    <>
      <label>
        Срок проверки
        <input
          type="datetime-local"
          step={1}
          required
          value={localDateTime(value.timestamp)}
          onChange={(event) => {
            const date = new Date(event.target.value);
            onChange({
              ...value,
              timestamp: Number.isFinite(date.getTime()) ? date.toISOString() : '',
              checkSchedule: {
                ...value.checkSchedule,
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              },
            });
          }}
        />
      </label>
      <label>
        Периодичность
        <select
          value={value.checkSchedule.recurrence}
          onChange={(event) =>
            onChange({
              ...value,
              checkSchedule: {
                ...value.checkSchedule,
                recurrence: event.target.value as CheckRecurrence,
              },
            })
          }
        >
          {Object.entries(recurrenceLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={value.checkNotificationsEnabled}
          onChange={(event) =>
            onChange({ ...value, checkNotificationsEnabled: event.target.checked })
          }
        />
        Уведомлять на Android
      </label>
    </>
  );
}
