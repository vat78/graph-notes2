import { checkDifferences, isCheckedNote } from '@my-notes/shared/local-notes';
import type { CheckOutcome, Note } from '@my-notes/shared/notes';
import type { CheckResolution } from '@my-notes/shared/sync';
import { outcomeLabels } from './CheckFields';

export function CheckConflictForm({
  local,
  server,
  disabled,
  onResolve,
}: {
  local: Note;
  server: Note;
  disabled: boolean;
  onResolve: (resolution: CheckResolution) => void;
}) {
  if (!isCheckedNote(local) || !isCheckedNote(server)) return null;
  const differences = checkDifferences(local, server);
  return (
    <form
      className="check-conflict"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onResolve({
          settings: data.get('settings') === 'local' ? 'local' : 'server',
          outcomes: Object.fromEntries(
            differences.results.map((row) => [
              row.local.scheduledAt,
              data.get(row.local.scheduledAt) as CheckOutcome,
            ]),
          ),
          expectedLocal: local,
        });
      }}
    >
      <fieldset disabled={disabled}>
        <legend>Объединение журнала проверки</legend>
        {differences.settings && (
          <label>
            Какая версия названия, описания, расписания и уведомлений останется
            <select name="settings" required defaultValue="">
              <option value="" disabled>
                Выберите версию
              </option>
              <option value="local">С этого устройства</option>
              <option value="server">С сервера</option>
            </select>
          </label>
        )}
        {differences.results.map((row) => (
          <label key={row.local.scheduledAt}>
            {new Date(row.local.scheduledAt).toLocaleString('ru-RU')}
            <select name={row.local.scheduledAt} required defaultValue="">
              <option value="" disabled>
                Выберите результат
              </option>
              <option value={row.local.outcome}>
                {outcomeLabels[row.local.outcome]} · на этом устройстве
              </option>
              <option value={row.server.outcome}>
                {outcomeLabels[row.server.outcome]} · на сервере
              </option>
            </select>
          </label>
        ))}
        <button type="submit">Объединить журнал</button>
      </fieldset>
    </form>
  );
}
