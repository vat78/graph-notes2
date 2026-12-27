import { createPortal } from 'react-dom';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { isHealthResponse } from '@my-notes/shared/health';
import { TYPE_TASK, type LocalNotes, type CsvImportResult } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { notesToCsv } from '@my-notes/shared/csv';
import {
  resolveSyncConflict,
  SyncClient,
  type CheckResolution,
  type ConflictResolution,
} from '@my-notes/shared/sync';
import { readServerToken, saveServerToken, serverRequest } from './server-connection';
import { httpTransport } from './sync-transport';
import { downloadNotesCsv } from './export-notes';
import { openLocalNotes } from './storage/open';
import { CalendarWorkspace } from './CalendarWorkspace';
import { NoteAlarms } from './NoteAlarms';
import { TaskWorkspace } from './TaskWorkspace';
import { DirectoryWorkspace } from './DirectoryWorkspace';
import { RecordCardDialog } from './RecordCardDialog';
import { directories, isDirectoryView, type AppView } from './directories';
import { SearchWorkspace } from './SearchWorkspace';
import { SyncIssues } from './SyncIssues';
import { useLinkedNoteComposers } from './use-linked-note-composers';

let opening: Promise<LocalNotes> | undefined;
type Snapshot = Awaited<ReturnType<LocalNotes['snapshot']>>;
export function LocalWorkspace({
  syncSlot,
  view,
  narrow,
  projectVisit,
  onViewChange,
}: {
  syncSlot: HTMLDivElement | null;
  view: AppView;
  narrow: boolean;
  projectVisit: number;
  onViewChange: (view: AppView) => void;
}) {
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
  const startupSyncPending = useRef(true);
  const [recordTarget, setRecordTarget] = useState<string>();
  const [cardId, setCardId] = useState<string>();
  const linkedNotes = useLinkedNoteComposers(service, refreshCardData);
  const [address, setAddress] = useState(
    localStorage.getItem('serverAddress') ??
      import.meta.env.VITE_API_URL ??
      'http://localhost:3000',
  );
  const [checking, setChecking] = useState(false);
  const [apiToken, setApiToken] = useState(() => readServerToken(localStorage, address));
  const [connectionResult, setConnectionResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  async function checkConnection(event: FormEvent) {
    event.preventDefault();
    setChecking(true);
    setConnectionResult(null);
    try {
      const response = await serverRequest(address, apiToken, '/health', undefined, true);
      const data: unknown = await response.json();
      if (!isHealthResponse(data)) throw new Error('Сервер вернул несовместимый ответ.');
      setConnectionResult({
        ok: true,
        text: 'Соединение установлено. Сервер «Мои заметки» работает.',
      });
    } catch (error) {
      setConnectionResult({
        ok: false,
        text:
          error instanceof Error && error.name === 'TimeoutError'
            ? 'Сервер не ответил за 8 секунд.'
            : `Не удалось подключиться. ${error instanceof Error ? error.message : 'Проверьте адрес и сеть.'}`,
      });
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    if (!recordTarget) return;
    const frame = requestAnimationFrame(() => setRecordTarget(undefined));
    return () => cancelAnimationFrame(frame);
  }, [recordTarget]);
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
  async function synchronize(requestLocalNetwork = false) {
    if (!service || busy || syncRunning.current) return;
    syncRunning.current = true;
    setSyncing(true);
    setError('');
    setStatus('');
    let succeeded = false;
    try {
      const transport = await httpTransport(service.store, address, apiToken, requestLocalNetwork);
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
    if (!service) return;
    const atStartup = startupSyncPending.current;
    startupSyncPending.current = false;
    if (!address.trim() || !apiToken.trim()) return;
    if (atStartup) automaticSync();
    const timer = window.setInterval(automaticSync, 60_000);
    window.addEventListener('online', automaticSync);
    document.addEventListener('visibilitychange', automaticSync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', automaticSync);
      document.removeEventListener('visibilitychange', automaticSync);
    };
  }, [service, address, apiToken]);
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
  async function refreshCardData() {
    if (service) setData(await service.snapshot());
  }
  function showRecord(note: Note) {
    const destination =
      note.typeId === TYPE_TASK
        ? 'tasks'
        : (Object.keys(directories) as (keyof typeof directories)[]).find((key) =>
            directories[key].typeIds.some((id) => id === note.typeId),
          );
    if (view === 'search' || !destination) {
      setCardId(note.id);
      return;
    }
    setCardId(undefined);
    setRecordTarget(note.id);
    onViewChange(destination);
  }
  const card = cardId ? data?.notes.find((note) => note.id === cardId) : undefined;
  return (
    <section className="workspace" aria-label="Содержимое раздела">
      {syncSlot &&
        data &&
        createPortal(
          <div
            className="navigation-sync"
            data-pending={!!error || !!data.operations.length || !data.lastSync || syncing}
          >
            {syncing
              ? 'Синхронизация…'
              : data.operations.length
                ? 'В очереди · ' + data.operations.length
                : error
                  ? 'Проверьте обмен'
                  : data.lastSync
                    ? 'Синхронизировано'
                    : 'Локальные данные'}
          </div>,
          syncSlot,
        )}
      {card && data && service && (
        <RecordCardDialog
          record={card}
          notes={data.notes}
          types={data.types}
          references={data.references}
          service={service}
          linkedNotes={linkedNotes}
          onChange={refreshCardData}
          onClose={() => setCardId(undefined)}
          onOpen={view === 'calendar' ? (note) => setCardId(note.id) : showRecord}
        />
      )}
      {data && <NoteAlarms notes={data.notes} />}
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
          onOpen={showRecord}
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
      ) : view !== 'settings' ? (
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
          <section className="settings-group" aria-labelledby="sync-settings">
            <h2 id="sync-settings">Синхронизация</h2>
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
                onChange={(event) => {
                  const value = event.target.value;
                  setAddress(value);
                  setApiToken(readServerToken(localStorage, value));
                  setConnectionResult(null);
                  localStorage.setItem('serverAddress', value);
                }}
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
                onChange={(event) => {
                  const value = event.target.value.trim();
                  setApiToken(value);
                  saveServerToken(localStorage, address, value);
                  setConnectionResult(null);
                }}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
              />
            </label>
            <button type="button" disabled={busy || syncing} onClick={() => void synchronize(true)}>
              {busy || syncing ? 'Обработка…' : 'Синхронизировать'}
            </button>
            <p className="hint">
              Автоматически при запуске и раз в минуту, пока приложение активно и есть сеть.
              Последний обмен:{' '}
              {data.lastSync ? new Date(data.lastSync).toLocaleString() : 'ещё не выполнялся'} ·
              Позиция: {data.cursor}
            </p>
            {status && (
              <p>
                <output aria-live="polite">{status}</output>
              </p>
            )}
            <details>
              <summary>Проверка соединения с сервером</summary>
              <form onSubmit={checkConnection}>
                <button disabled={checking || busy || syncing}>
                  {checking ? 'Подключение…' : 'Проверить соединение'}
                </button>
              </form>
              <div
                className={
                  connectionResult
                    ? connectionResult.ok
                      ? 'result success'
                      : 'result error'
                    : undefined
                }
              >
                <output aria-live="polite">{connectionResult?.text}</output>
              </div>
              <p className="hint">
                На телефоне используйте адрес компьютера в общей Wi-Fi сети или USB-подключение
                через adb reverse.
              </p>
            </details>
            <SyncIssues
              issues={data.syncIssues}
              disabled={busy || syncing}
              onResolve={(id, resolution) => void resolveConflict(id, resolution)}
            />
            <details>
              <summary>Очередь изменений ({data.operations.length})</summary>
              <p className="hint">Устройство: {data.deviceId}</p>
              <pre>{JSON.stringify(data.operations, null, 2)}</pre>
            </details>
          </section>
          <section className="settings-group" aria-labelledby="csv-settings">
            <h2 id="csv-settings">Импорт и экспорт данных</h2>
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
                    Импортировано: добавлено {importSummary.added}, обновлено{' '}
                    {importSummary.updated}, без изменений {importSummary.unchanged}.
                  </output>
                </p>
              )}
            </div>
          </section>
        </>
      )}
    </section>
  );
}
