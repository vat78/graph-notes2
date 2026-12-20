import { useCurrentTime } from './use-current-time';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import {
  TYPE_NOTE,
  TYPE_CHECK,
  TYPE_PAGE,
  TYPE_TASK,
  TYPE_TECHNICAL,
  DEMO_USER,
  LocalNotes,
  defaultNoteStart,
  isCheckedNote,
  type CsvImportResult,
  type NoteInput,
  type TypeInput,
} from '@my-notes/shared/local-notes';
import type { FieldValue, Note } from '@my-notes/shared/notes';
import { referenceTarget } from '@my-notes/shared/references';
import { notesToCsv } from '@my-notes/shared/csv';
import {
  resolveSyncConflict,
  SyncClient,
  type CheckResolution,
  type ConflictResolution,
} from '@my-notes/shared/sync';
import { Capacitor } from '@capacitor/core';
import { httpTransport } from './sync-transport';
import { downloadNotesCsv } from './export-notes';
import { openLocalNotes } from './storage/open';
import { compareNotesNewestFirst } from './note-order';
import { ReferenceEditor } from './ReferenceEditor';
import { ReferenceText } from './ReferenceText';
import { CalendarWorkspace } from './CalendarWorkspace';
import { NoteTimeFields } from './NoteTimeFields';
import { NoteAlarms } from './NoteAlarms';
import { noteTimeLabel } from './note-time';
import { TaskWorkspace } from './TaskWorkspace';
import { DirectoryWorkspace } from './DirectoryWorkspace';
import { ContactCard } from './ContactCard';
import { ParentSelect } from './ParentSelect';
import { directories, isDirectoryView, type AppView } from './directories';
import { MergeRecordDialog } from './MergeRecordDialog';
import { TaskIcon } from './TaskIcon';
import { SearchWorkspace } from './SearchWorkspace';
import { RecordLinks } from './RecordLinks';
import { recordFeed } from './record-feed';
import { recordRelations } from './record-relations';
import { CheckFields, checkDraft } from './CheckFields';
import { CheckActions, CheckResults } from './CheckResults';
import { CheckConflictForm } from './CheckConflictForm';

let opening: Promise<LocalNotes> | undefined;
type Snapshot = Awaited<ReturnType<LocalNotes['snapshot']>>;
const newType = (): TypeInput => ({
  name: '',
  color: '#e8f4fd',
  icon: '📌',
  referenceable: true,
  hierarchical: false,
  searchSymbol: '#',
  fields: [],
});
export function LocalWorkspace({
  view,
  narrow,
  projectVisit,
  address,
  apiToken,
  onApiTokenChange,
  onAddressChange,
  onViewChange,
}: {
  view: AppView;
  narrow: boolean;
  projectVisit: number;
  address: string;
  apiToken: string;
  onApiTokenChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onViewChange: (view: AppView) => void;
}) {
  const now = useCurrentTime();
  const [service, setService] = useState<LocalNotes>();
  const [data, setData] = useState<Snapshot>();
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [importSummary, setImportSummary] = useState<CsvImportResult>();
  const importInput = useRef<HTMLInputElement>(null);
  const syncRunning = useRef(false);
  const [editBase, setEditBase] = useState<Note>();
  const [mergeRecord, setMergeRecord] = useState<Note>();
  const editing = editBase?.id;
  const [editorVersion, setEditorVersion] = useState(0);
  const [draft, setDraft] = useState<NoteInput>({
    typeId: TYPE_NOTE,
    text: '',
    textFormat: 'plain',
  });
  const [typeEditing, setTypeEditing] = useState<string>();
  const [typeDraft, setTypeDraft] = useState<TypeInput>(newType);
  const [recordTarget, setRecordTarget] = useState<string>();
  const [contactId, setContactId] = useState<string>();
  const [relationsPanel, setRelationsPanel] = useState<{ id: string; typeId: string }>();
  useEffect(() => {
    if (!recordTarget) return;
    const frame = requestAnimationFrame(() => {
      if (view === 'records') {
        const card = document.getElementById(`note-${recordTarget}`);
        card?.scrollIntoView({ block: 'center' });
        card?.focus({ preventScroll: true });
      }
      setRecordTarget(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, recordTarget]);
  useEffect(() => {
    let active = true;
    opening ??= openLocalNotes();
    opening
      .then(async (notes) => {
        const snapshot = await notes.snapshot();
        if (active) {
          setService(notes);
          setData(snapshot);
        }
      })
      .catch((reason) => {
        if (active) setError(`Не удалось открыть локальные данные: ${String(reason)}`);
      });
    return () => {
      active = false;
    };
  }, []);
  async function synchronize() {
    if (!service || busy || syncRunning.current) return;
    syncRunning.current = true;
    setSyncing(true);
    setError('');
    setStatus('');
    let succeeded = false;
    try {
      const transport = await httpTransport(service.store, address, apiToken);
      await new SyncClient(service.store, transport).run();
      succeeded = true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      try {
        setData(await service.snapshot());
        if (succeeded) setStatus('Обмен завершён.');
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        syncRunning.current = false;
        setSyncing(false);
      }
    }
  }
  const automaticSync = useEffectEvent(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) void synchronize();
  });
  useEffect(() => {
    if (!service || !address.trim() || !apiToken.trim()) return;
    const timer = window.setInterval(automaticSync, 60_000);
    window.addEventListener('online', automaticSync);
    document.addEventListener('visibilitychange', automaticSync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', automaticSync);
      document.removeEventListener('visibilitychange', automaticSync);
    };
  }, [service, address, apiToken]);
  async function save(work: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await work();
      done();
      setData(await service!.snapshot());
      setStatus('Сохранено на устройстве вместе с очередью изменений.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  function exportCsv() {
    if (!data || busy || syncing) return;
    try {
      downloadNotesCsv(notesToCsv(data.notes, data.types));
      setExportMessage(`Экспортировано записей: ${data.notes.length}.`);
    } catch (reason) {
      setExportMessage(
        `Не удалось экспортировать CSV: ${reason instanceof Error ? reason.message : String(reason)}`,
      );
    }
  }
  async function importCsv(file: File) {
    if (!service || busy || syncing) return;
    setBusy(true);
    setError('');
    setStatus('');
    setImportSummary(undefined);
    try {
      const result = await service.importCsv(await file.text());
      setData(await service.snapshot());
      setImportSummary(result);
    } catch (reason) {
      setError(
        `Не удалось импортировать CSV: ${reason instanceof Error ? reason.message : String(reason)}`,
      );
    } finally {
      setBusy(false);
    }
  }
  async function resolveConflict(id: string, resolution: ConflictResolution | CheckResolution) {
    if (!service || busy || syncing) return;
    if (
      resolution === 'server' &&
      !window.confirm(
        'Заменить локальную запись серверной? Неотправленные правки этой записи будут убраны из очереди (их снимки останутся в архиве).',
      )
    )
      return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await resolveSyncConflict(service.store, id, resolution);
      setData(await service.snapshot());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
      return;
    }
    setBusy(false);
    if (navigator.onLine) {
      await synchronize();
    } else {
      setStatus(
        typeof resolution !== 'string'
          ? 'Объединённый журнал сохранён на устройстве.'
          : resolution === 'local'
            ? 'Локальная копия будет отправлена на сервер при следующем обмене.'
            : 'Локальная запись заменена серверной версией.',
      );
    }
  }
  const resetNote = () => {
    setEditorVersion((version) => version + 1);
    setEditBase(undefined);
    setDraft({ typeId: TYPE_NOTE, text: '', textFormat: 'plain' });
  };
  const edit = (note: Note) => {
    setEditorVersion((version) => version + 1);
    setEditBase(note);
    setDraft({
      typeId: note.typeId,
      title: note.title,
      timestamp: note.timestamp,
      startedAt: note.startedAt,
      text: note.text,
      textFormat: note.textFormat,
      parentId: note.parentId,
      fieldValues: structuredClone(note.fieldValues),
      ...(note.check ? checkDraft(note) : {}),
    });
    setStatus('');
  };
  const setField = (id: string, value: FieldValue | undefined) => {
    const values = { ...draft.fieldValues };
    if (value === undefined) delete values[id];
    else values[id] = value;
    setDraft({ ...draft, fieldValues: values });
  };
  function showRecord(note: Note) {
    if (note.typeId === 'type-contact') {
      setContactId(note.id);
      return;
    }
    setContactId(undefined);
    setRecordTarget(note.id);
    const directory = (Object.keys(directories) as (keyof typeof directories)[]).find((key) =>
      directories[key].typeIds.some((id) => id === note.typeId),
    );
    onViewChange(note.typeId === TYPE_TASK ? 'tasks' : (directory ?? 'records'));
  }
  const contact =
    data && contactId ? referenceTarget(contactId, data.notes, data.types) : undefined;
  const type = data?.types.find((t) => t.id === draft.typeId);
  // Several pulled server variants can belong to one blocked operation; resolve against the latest.
  const activeConflicts = new Map<string, string>();
  for (const issue of data?.syncIssues ?? []) {
    if (issue.pending && issue.result.status === 'conflict')
      activeConflicts.set(`${issue.operation.entity}:${issue.operation.entityId}`, issue.id);
  }
  return (
    <section className="workspace" aria-label="Содержимое раздела">
      {contact && data && service && (
        <ContactCard
          contact={contact}
          notes={data.notes}
          types={data.types}
          references={data.references}
          service={service}
          onChange={async () => setData(await service.snapshot())}
          onClose={() => setContactId(undefined)}
          onOpen={showRecord}
        />
      )}
      {mergeRecord && data && service && (
        <MergeRecordDialog
          record={mergeRecord}
          notes={data.notes}
          service={service}
          onCancel={() => setMergeRecord(undefined)}
          onMerged={async (target) => {
            setData(await service.snapshot());
            if (editing === mergeRecord.id) resetNote();
            setMergeRecord(undefined);
            setRecordTarget(target.id);
          }}
        />
      )}
      {data && <NoteAlarms notes={data.notes} />}
      {view === 'records' && <h2>Локальные записи</h2>}
      {error && (
        <p role="alert" className="result error">
          {error}
        </p>
      )}
      {!data || !service ? (
        <p>
          {error
            ? 'Перезапустите приложение, чтобы повторить открытие хранилища.'
            : 'Открытие хранилища…'}
        </p>
      ) : view === 'search' ? (
        <SearchWorkspace
          notes={data.notes}
          types={data.types}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onOpen={showRecord}
        />
      ) : view === 'calendar' ? (
        <CalendarWorkspace
          notes={data.notes}
          types={data.types}
          service={service}
          onChange={async () => setData(await service.snapshot())}
          onOpenCheck={showRecord}
        />
      ) : isDirectoryView(view) ? (
        <DirectoryWorkspace
          key={view}
          view={view}
          notes={data.notes}
          types={data.types}
          references={data.references}
          service={service}
          targetId={recordTarget}
          onChange={async () => setData(await service.snapshot())}
          onShowRecord={showRecord}
        />
      ) : view !== 'records' ? (
        <TaskWorkspace
          key={view}
          tree={view === 'projects'}
          narrow={narrow}
          projectVisit={projectVisit}
          targetId={recordTarget}
          notes={data.notes}
          types={data.types}
          references={data.references}
          service={service}
          onChange={async () => setData(await service.snapshot())}
          onShowRecord={showRecord}
        />
      ) : (
        <>
          <p className="hint">Хранилище: {service.store.kind} · Пользователь прототипа</p>
          <p>
            В очереди: <strong>{data.operations.length}</strong> ·{' '}
            {data.operations.length ? 'Не синхронизировано' : 'Синхронизировано'}
          </p>
          <label>
            Адрес сервера
            <input
              aria-label="Адрес сервера"
              type="url"
              value={address}
              disabled={busy || syncing}
              onChange={(event) => onAddressChange(event.target.value)}
              spellCheck={false}
              autoCapitalize="none"
            />
          </label>
          <label>
            Ключ доступа
            <input
              aria-label="Ключ доступа"
              type="password"
              value={apiToken}
              disabled={busy || syncing}
              onChange={(event) => onApiTokenChange(event.target.value.trim())}
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
            />
          </label>
          <button type="button" disabled={busy || syncing} onClick={() => void synchronize()}>
            {busy || syncing ? 'Обработка…' : 'Синхронизировать'}
          </button>
          <p className="hint">
            Автоматически раз в минуту, пока приложение активно и есть сеть. Последний обмен:{' '}
            {data.lastSync ? new Date(data.lastSync).toLocaleString() : 'ещё не выполнялся'} ·
            Позиция: {data.cursor}
          </p>
          <div>
            <button
              type="button"
              className="secondary"
              disabled={busy || syncing || Capacitor.getPlatform() === 'android'}
              onClick={exportCsv}
            >
              Экспортировать в CSV
            </button>
            <p className="hint">
              {Capacitor.getPlatform() === 'android'
                ? 'Экспорт CSV пока доступен только в браузере.'
                : 'Все записи всех типов со всеми полями, включая ID и ссылки [[id]] для восстановления связей.'}
            </p>
            {exportMessage && (
              <p>
                <output aria-live="polite">{exportMessage}</output>
              </p>
            )}
          </div>
          <div>
            <input
              ref={importInput}
              type="file"
              accept=".csv,text/csv"
              aria-label="Файл CSV для импорта"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importCsv(file);
              }}
            />
            <button
              type="button"
              className="secondary"
              disabled={busy || syncing || Capacitor.getPlatform() === 'android'}
              onClick={() => importInput.current?.click()}
            >
              Импортировать из CSV
            </button>
            <p className="hint">
              {Capacitor.getPlatform() === 'android'
                ? 'Импорт CSV пока доступен только в браузере.'
                : 'Файл того же формата: новые записи создаются с revisionId = null, у существующих сохраняются локальные revisionId и createdAt. Неизвестные типы сначала синхронизируйте с сервером.'}
            </p>
            {importSummary && (
              <p>
                <output aria-live="polite">
                  Импортировано: добавлено {importSummary.added}, обновлено {importSummary.updated},
                  без изменений {importSummary.unchanged}.
                </output>
              </p>
            )}
          </div>
          <details>
            <summary>Сбои и конфликты ({data.syncIssues.length})</summary>
            <p className="hint">
              Конфликт или отказ сохраняет оба варианта и останавливает отправку очереди. Для
              проверок результаты за разные сроки объединяются. Если отметки расходятся, выберите
              исход для каждого спорного срока.
            </p>
            {!data.syncIssues.length && <p>Сохранённых конфликтов и отказов нет.</p>}
            {data.syncIssues.map((issue) => {
              const conflictKey = `${issue.operation.entity}:${issue.operation.entityId}`;
              const resolvable =
                issue.pending &&
                issue.result.status === 'conflict' &&
                activeConflicts.get(conflictKey) === issue.id;
              const superseded =
                issue.pending &&
                issue.result.status === 'conflict' &&
                activeConflicts.has(conflictKey) &&
                !resolvable;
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
                    {issue.pending ? 'Операция остаётся в очереди' : 'Сохранённый случай'}
                  </p>
                  {resolvable && checkConflict && (
                    <CheckConflictForm
                      local={issue.currentLocal as Note}
                      server={remote as Note}
                      disabled={busy || syncing}
                      onResolve={(resolution) => void resolveConflict(issue.id, resolution)}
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
                  {superseded && (
                    <p className="hint">
                      Промежуточная серверная версия. Разрешение конфликта доступно в карточке
                      последней версии этой записи.
                    </p>
                  )}
                  {resolvable && issue.result.status === 'conflict' && !checkConflict && (
                    <div className="sync-issue-actions">
                      <button
                        type="button"
                        disabled={busy || syncing}
                        onClick={() => void resolveConflict(issue.id, 'local')}
                      >
                        Предпочесть локальную
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy || syncing}
                        onClick={() => void resolveConflict(issue.id, 'server')}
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
                  {issue.pending && issue.result.status === 'rejected' && issue.conflicted && (
                    <div className="sync-issue-actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy || syncing}
                        onClick={() => void resolveConflict(issue.id, 'server')}
                      >
                        Предпочесть серверную
                      </button>
                      <p className="hint">
                        Сервер отклонил локальную версию. Можно убрать эту правку из очереди и
                        заменить локальную запись сохранённой серверной версией.
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
          </details>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void save(() => service.saveNote(draft, editing, editBase), resetNote);
            }}
          >
            <fieldset disabled={busy}>
              <legend>{editing ? 'Редактирование записи' : 'Новая запись'}</legend>
              <label>
                Тип
                <select
                  aria-label="Тип записи"
                  value={draft.typeId}
                  disabled={!!editing}
                  onChange={(event) => {
                    const next = data.types.find((t) => t.id === event.target.value)!;
                    setDraft({
                      typeId: next.id,
                      text: draft.text,
                      textFormat: next.id === TYPE_PAGE ? 'plain' : draft.textFormat,
                      ...(next.referenceable ? { title: '' } : {}),
                      ...(next.hierarchical ? { parentId: null } : {}),
                      ...(next.id === TYPE_CHECK ? checkDraft() : {}),
                    });
                  }}
                >
                  {data.types
                    .filter((t) => t.id !== TYPE_TECHNICAL)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.icon} {t.name}
                      </option>
                    ))}
                </select>
              </label>
              {type?.referenceable && (
                <label>
                  Заголовок
                  <input
                    required
                    aria-label="Заголовок"
                    value={draft.title ?? ''}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                </label>
              )}
              {type?.hierarchical && (
                <ParentSelect
                  notes={data.notes}
                  typeId={type.id}
                  value={draft.parentId ?? null}
                  excludeId={editing}
                  onChange={(parentId) => setDraft({ ...draft, parentId })}
                  disabled={busy}
                />
              )}
              {draft.typeId !== TYPE_PAGE && (
                <label>
                  Формат
                  <select
                    aria-label="Формат текста"
                    value={draft.textFormat}
                    onChange={(event) =>
                      setDraft({ ...draft, textFormat: event.target.value as Note['textFormat'] })
                    }
                  >
                    <option>plain</option>
                    <option>markdown</option>
                    <option>html</option>
                  </select>
                </label>
              )}
              <ReferenceEditor
                disabled={busy}
                key={`${editing ?? 'new'}-${editorVersion}`}
                text={draft.text}
                format={draft.textFormat}
                notes={data.notes}
                types={data.types}
                service={service!}
                onRefresh={async () => setData(await service!.snapshot())}
                onChange={(text) => setDraft({ ...draft, text })}
                onNavigate={showRecord}
              />
              {draft.typeId === TYPE_NOTE && (
                <NoteTimeFields
                  value={{
                    timestamp: draft.timestamp ?? now,
                    startedAt:
                      draft.startedAt ??
                      (editing
                        ? draft.timestamp!
                        : defaultNoteStart(data.notes, draft.timestamp ?? now)),
                  }}
                  onChange={(period) => setDraft({ ...draft, ...period })}
                />
              )}
              {draft.typeId === TYPE_CHECK && (
                <CheckFields
                  value={{
                    timestamp: draft.timestamp ?? '',
                    checkSchedule: draft.checkSchedule ?? checkDraft().checkSchedule,
                  }}
                  onChange={(value) => setDraft({ ...draft, ...value })}
                />
              )}
              {editing && ![TYPE_NOTE, TYPE_PAGE, TYPE_CHECK].includes(draft.typeId) && (
                <label>
                  Время записи (ISO 8601)
                  <input
                    aria-label="Время записи"
                    required
                    value={draft.timestamp ?? ''}
                    onChange={(event) => setDraft({ ...draft, timestamp: event.target.value })}
                  />
                </label>
              )}
              {type?.fields.map((field) => (
                <label key={field.id}>
                  {field.name}
                  {field.required ? ' *' : ''}
                  {field.valueType === 'boolean' ? (
                    <select
                      aria-label={field.name}
                      value={String(draft.fieldValues?.[field.id] ?? field.defaultValue ?? '')}
                      onChange={(event) =>
                        setField(
                          field.id,
                          event.target.value === '' ? undefined : event.target.value === 'true',
                        )
                      }
                    >
                      <option value="">Не задано</option>
                      <option value="false">Нет</option>
                      <option value="true">Да</option>
                    </select>
                  ) : (
                    <input
                      aria-label={field.name}
                      type={
                        field.valueType === 'date'
                          ? 'date'
                          : field.valueType === 'number'
                            ? 'number'
                            : 'text'
                      }
                      step={field.valueType === 'number' ? 'any' : undefined}
                      placeholder={
                        field.valueType === 'datetime'
                          ? '2026-12-05T12:00:00+03:00'
                          : field.defaultValue === undefined
                            ? ''
                            : `По умолчанию: ${field.defaultValue}`
                      }
                      value={String(draft.fieldValues?.[field.id] ?? '')}
                      onChange={(event) =>
                        setField(
                          field.id,
                          event.target.value === ''
                            ? undefined
                            : field.valueType === 'number'
                              ? Number(event.target.value)
                              : event.target.value,
                        )
                      }
                    />
                  )}
                </label>
              ))}
              <button>{busy ? 'Сохранение…' : 'Сохранить запись'}</button>
              {editing && (
                <button type="button" className="secondary" onClick={resetNote}>
                  Отменить редактирование
                </button>
              )}
            </fieldset>
          </form>
          <p>
            <output aria-live="polite">{status}</output>
          </p>
          <ul className="notes">
            {[...data.notes].sort(compareNotesNewestFirst).map((note) => {
              const noteType = data.types.find((t) => t.id === note.typeId);
              const related =
                relationsPanel?.id === note.id
                  ? recordRelations(
                      note,
                      recordFeed(note.id, data.notes, data.types, data.references),
                      data.notes,
                      data.types,
                      data.references,
                    ).types.find(({ type }) => type.id === relationsPanel.typeId)
                  : undefined;
              return (
                <li
                  key={note.id}
                  id={`note-${note.id}`}
                  tabIndex={-1}
                  style={{ borderLeftColor: noteType?.color }}
                >
                  <p className="hint">
                    {noteType?.icon} {noteType?.name} ·{' '}
                    {note.typeId === TYPE_NOTE
                      ? noteTimeLabel(note)
                      : new Date(note.timestamp).toLocaleString()}{' '}
                    ·{' '}
                    {data.operations.some((op) => op.entity === 'note' && op.entityId === note.id)
                      ? 'Не синхронизировано'
                      : 'Синхронизировано'}
                  </p>
                  {note.title && <h3>{note.title}</h3>}
                  <p>
                    <ReferenceText
                      text={note.text || 'Пустой текст'}
                      format={note.textFormat}
                      notes={data.notes}
                      types={data.types}
                      onNavigate={showRecord}
                    />
                  </p>
                  {note.typeId === TYPE_CHECK && (
                    <>
                      <CheckActions
                        record={note}
                        service={service}
                        onChange={async () => setData(await service.snapshot())}
                        disabled={busy || editing === note.id}
                      />
                      <details>
                        <summary>Результаты проверки</summary>
                        <CheckResults checks={[note]} />
                      </details>
                    </>
                  )}
                  {[TYPE_PAGE, TYPE_CHECK]
                    .filter(
                      (typeId) =>
                        (typeId === TYPE_CHECK || noteType?.referenceable) &&
                        data.types.some((type) => type.id === typeId && !type.deletedAt),
                    )
                    .map((typeId) => {
                      const checks = typeId === TYPE_CHECK;
                      const label = checks ? 'Связанные проверки' : 'Связанные страницы';
                      const expanded =
                        relationsPanel?.id === note.id && relationsPanel.typeId === typeId;
                      return (
                        <button
                          key={typeId}
                          type="button"
                          className="task-icon-button"
                          aria-label={label}
                          title={label}
                          aria-expanded={expanded}
                          onClick={() =>
                            setRelationsPanel(expanded ? undefined : { id: note.id, typeId })
                          }
                        >
                          <TaskIcon kind={checks ? 'check' : 'page'} />
                        </button>
                      );
                    })}
                  {related &&
                    (related.type.id === TYPE_CHECK ? (
                      <CheckResults
                        checks={[...related.direct, ...related.incoming, ...related.indirect]}
                        onOpen={showRecord}
                      />
                    ) : (
                      <RecordLinks
                        items={[...related.direct, ...related.incoming, ...related.indirect]}
                        label="Связанные страницы"
                        empty="Связанных страниц пока нет"
                        types={data.types}
                        onOpen={showRecord}
                      />
                    ))}
                  <details>
                    <summary>Данные записи</summary>
                    <pre>{JSON.stringify(note, null, 2)}</pre>
                  </details>
                  {note.typeId !== TYPE_TECHNICAL && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        void save(
                          () => service.deleteNote(note.id),
                          () => {
                            if (editing === note.id) resetNote();
                          },
                        )
                      }
                    >
                      Удалить{note.title ? `: ${note.title}` : ''}
                    </button>
                  )}
                  {![TYPE_NOTE, TYPE_TECHNICAL, TYPE_CHECK].includes(note.typeId) && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || note.id === DEMO_USER}
                      title={
                        note.id === DEMO_USER
                          ? 'Тестовый пользователь нужен для работы прототипа'
                          : 'Объединить'
                      }
                      onClick={() => setMergeRecord(note)}
                    >
                      <TaskIcon kind="merge" />
                      Объединить{note.title ? `: ${note.title}` : ''}
                    </button>
                  )}
                  {note.typeId !== TYPE_TECHNICAL && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => edit(note)}
                    >
                      Редактировать{note.title ? `: ${note.title}` : ''}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <details>
            <summary>Индекс ссылок ({data.references.length})</summary>
            <pre>{JSON.stringify(data.references, null, 2)}</pre>
          </details>
          <details>
            <summary>Типы записей</summary>
            <ul>
              {data.types.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      setTypeEditing(t.id);
                      setTypeDraft(structuredClone(t));
                    }}
                  >
                    {t.icon} {t.name} — изменить
                  </button>
                </li>
              ))}
            </ul>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save(
                  () => service.saveType(typeDraft, typeEditing),
                  () => {
                    setTypeEditing(undefined);
                    setTypeDraft(newType());
                  },
                );
              }}
            >
              <fieldset disabled={busy}>
                <legend>{typeEditing ? 'Редактирование типа' : 'Новый тип'}</legend>
                <label>
                  Название типа
                  <input
                    required
                    aria-label="Название типа"
                    value={typeDraft.name}
                    onChange={(event) => setTypeDraft({ ...typeDraft, name: event.target.value })}
                  />
                </label>
                <label>
                  Цвет
                  <input
                    aria-label="Цвет типа"
                    type="color"
                    value={typeDraft.color}
                    onChange={(event) => setTypeDraft({ ...typeDraft, color: event.target.value })}
                  />
                </label>
                <label>
                  Значок
                  <input
                    required
                    aria-label="Значок типа"
                    value={typeDraft.icon}
                    onChange={(event) => setTypeDraft({ ...typeDraft, icon: event.target.value })}
                  />
                </label>
                <label>
                  Символ поиска
                  <input
                    aria-label="Символ поиска"
                    value={typeDraft.searchSymbol}
                    onChange={(event) =>
                      setTypeDraft({ ...typeDraft, searchSymbol: event.target.value })
                    }
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    disabled={!!typeEditing}
                    checked={typeDraft.referenceable}
                    onChange={(event) =>
                      setTypeDraft({ ...typeDraft, referenceable: event.target.checked })
                    }
                  />
                  Можно ссылаться (есть заголовок)
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    disabled={!!typeEditing}
                    checked={typeDraft.hierarchical}
                    onChange={(event) =>
                      setTypeDraft({ ...typeDraft, hierarchical: event.target.checked })
                    }
                  />
                  Иерархия
                </label>
                <p className="hint">
                  Структура используемых типов и редактор определений дополнительных полей — в
                  следующих этапах. Тестовые поля есть у task.
                </p>
                <button>Сохранить тип</button>
                {typeEditing && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setTypeEditing(undefined);
                      setTypeDraft(newType());
                    }}
                  >
                    Новый тип
                  </button>
                )}
              </fieldset>
            </form>
          </details>
          <details>
            <summary>Очередь изменений ({data.operations.length})</summary>
            <p className="hint">Устройство: {data.deviceId}</p>
            <pre>{JSON.stringify(data.operations, null, 2)}</pre>
          </details>
        </>
      )}
    </section>
  );
}
