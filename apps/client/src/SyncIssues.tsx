import { isCheckedNote, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import type { CheckResolution, ConflictResolution } from '@my-notes/shared/sync';
import { CheckConflictForm } from './CheckConflictForm';

type Issue = Awaited<ReturnType<LocalNotes['snapshot']>>['syncIssues'][number];

function entityKey(issue: Issue) {
  return `${issue.operation.entity}:${issue.operation.entityId}`;
}

export function SyncIssues({
  issues,
  disabled,
  onResolve,
}: {
  issues: Issue[];
  disabled: boolean;
  onResolve: (id: string, resolution: ConflictResolution | CheckResolution) => void;
}) {
  // Only the latest server revision can be used to resolve a conflict.
  const latestConflicts = new Map<string, Issue>();
  for (const issue of issues)
    if (issue.pending && issue.result.status === 'conflict')
      latestConflicts.set(entityKey(issue), issue);

  const conflicts: Issue[] = [];
  const rejections: Issue[] = [];
  const history: Issue[] = [];
  for (const issue of issues) {
    if (!issue.pending) history.push(issue);
    else if (issue.result.status === 'rejected') rejections.push(issue);
    else if (latestConflicts.get(entityKey(issue)) === issue) conflicts.push(issue);
    else history.push(issue);
  }

  function renderIssue(issue: Issue, archived: boolean) {
    const resolvable = !archived && issue.result.status === 'conflict';
    const remote = issue.result.status === 'conflict' ? issue.result.current : undefined;
    const checkConflict =
      issue.operation.entity === 'note' &&
      isCheckedNote(issue.currentLocal as Note | undefined) &&
      !issue.currentLocal?.deletedAt &&
      isCheckedNote(remote as Note | undefined) &&
      !remote?.deletedAt;
    return (
      <article key={issue.id} className="sync-issue">
        <h3>
          {issue.operation.entity === 'note' ? 'Запись' : 'Тип'}:{' '}
          {checkConflict ? (issue.currentLocal as Note).title : issue.operation.entityId}
        </h3>
        <p>
          {issue.result.status === 'conflict'
            ? 'Конфликт ревизий'
            : `Отказ сервера: ${issue.result.message}`}
          {' · '}
          {archived
            ? issue.pending
              ? 'Промежуточная серверная версия'
              : 'Сохранённый случай'
            : 'Операция остаётся в очереди'}
        </p>
        {resolvable && checkConflict && (
          <CheckConflictForm
            local={issue.currentLocal as Note}
            server={remote as Note}
            disabled={disabled}
            onResolve={(resolution) => onResolve(issue.id, resolution)}
          />
        )}
        <h4>Сейчас на устройстве</h4>
        <p>{issue.currentLocal?.deletedAt ? 'Удалено локально' : 'Локальный вариант'}</p>
        <pre>{JSON.stringify(issue.currentLocal ?? null, null, 2)}</pre>
        <h4>Локальный вариант при обнаружении</h4>
        <pre>{JSON.stringify(issue.local, null, 2)}</pre>
        <h4>Отправленная операция</h4>
        <pre>{JSON.stringify(issue.operation, null, 2)}</pre>
        {issue.result.status === 'conflict' && (
          <>
            <h4>Сохранённый серверный вариант</h4>
            <p>
              {issue.result.current === null
                ? 'Записи на сервере не было'
                : issue.result.current.deletedAt
                  ? 'Удалено на сервере'
                  : 'Серверная ревизия'}
            </p>
            <pre>{JSON.stringify(issue.result.current, null, 2)}</pre>
          </>
        )}
        {resolvable && issue.result.status === 'conflict' && !checkConflict && (
          <div className="sync-issue-actions">
            <button type="button" disabled={disabled} onClick={() => onResolve(issue.id, 'local')}>
              Предпочесть локальную
            </button>
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => onResolve(issue.id, 'server')}
            >
              Предпочесть серверную
            </button>
            <p className="hint">
              {issue.result.current?.deletedAt
                ? 'На сервере запись удалена: замена серверной версией удалит её и локально, а восстановление поверх удаления сервер отклонит.'
                : 'Локальный выбор отправит текущую версию устройства при обмене. Серверный выбор заменит локальную запись и уберёт её неотправленные правки из очереди.'}
            </p>
          </div>
        )}
        {!archived && issue.result.status === 'rejected' && issue.conflicted && (
          <div className="sync-issue-actions">
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => onResolve(issue.id, 'server')}
            >
              Предпочесть серверную
            </button>
            <p className="hint">
              Сервер отклонил локальную версию. Можно убрать эту правку из очереди и заменить
              локальную запись сохранённой серверной версией.
            </p>
          </div>
        )}
      </article>
    );
  }

  return (
    <>
      <details>
        <summary>Активные конфликты ({conflicts.length})</summary>
        {conflicts.length ? (
          <>
            <p className="hint">
              Для проверок результаты за разные сроки объединяются. Если отметки расходятся,
              выберите исход для каждого спорного срока.
            </p>
            {conflicts.map((issue) => renderIssue(issue, false))}
          </>
        ) : (
          <p>Активных конфликтов нет.</p>
        )}
      </details>
      {rejections.length > 0 && (
        <details>
          <summary>Отказы сервера</summary>
          {rejections.map((issue) => renderIssue(issue, false))}
        </details>
      )}
      <details>
        <summary>История синхронизации</summary>
        {history.length ? (
          history.map((issue) => renderIssue(issue, true))
        ) : (
          <p>Сохранённых случаев пока нет.</p>
        )}
      </details>
    </>
  );
}
