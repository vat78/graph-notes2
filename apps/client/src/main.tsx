import { useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { isHealthResponse } from '@my-notes/shared/health';
import './style.css';
import { directories, type AppView } from './directories';
import { LocalWorkspace } from './LocalWorkspace';
import { readServerToken, saveServerToken, serverRequest } from './server-connection';

const views = ['tasks', 'calendar', 'projects', 'people', 'firms', 'tags', 'records'] as const;
const viewLabels: Record<AppView, string> = {
  tasks: 'Список задач',
  calendar: 'Календарь',
  projects: 'Проекты',
  people: directories.people.label,
  firms: directories.firms.label,
  tags: directories.tags.label,
  records: 'Записи',
};

function App() {
  const [view, setView] = useState<(typeof views)[number]>('tasks');
  const [address, setAddress] = useState(
    localStorage.getItem('serverAddress') ??
      import.meta.env.VITE_API_URL ??
      'http://localhost:3000',
  );
  const [pending, setPending] = useState(false);
  const [apiToken, setApiToken] = useState(() => readServerToken(localStorage, address));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function check(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const response = await serverRequest(address, apiToken, '/health');
      const data: unknown = await response.json();
      if (!isHealthResponse(data)) throw new Error('Сервер вернул несовместимый ответ.');
      setResult({ ok: true, text: 'Соединение установлено. Сервер «Мои заметки» работает.' });
    } catch (error) {
      setResult({
        ok: false,
        text:
          error instanceof Error && error.name === 'TimeoutError'
            ? 'Сервер не ответил за 8 секунд.'
            : `Не удалось подключиться. ${error instanceof Error ? error.message : 'Проверьте адрес и сеть.'}`,
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <main className={view !== 'records' ? 'task-screen' : undefined}>
      {view === 'records' && <p className="eyebrow">Технический прототип · этап 2</p>}
      <h1>Мои заметки</h1>
      {view === 'records' && (
        <>
          <p>Записи сохраняются на устройстве и доступны без связи с сервером.</p>
          <p className="platform">
            Клиент: {Capacitor.getPlatform() === 'android' ? 'Android' : 'браузер'}
          </p>
        </>
      )}
      <div role="tablist" aria-label="Разделы приложения" className="app-tabs">
        {views.map((tab, index) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`tab-${tab}`}
            aria-selected={view === tab}
            aria-controls={`panel-${tab}`}
            tabIndex={view === tab ? 0 : -1}
            onClick={() => setView(tab)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 'tasks'
                  : event.key === 'End'
                    ? 'records'
                    : views[
                        (index + (event.key === 'ArrowRight' ? 1 : -1) + views.length) %
                          views.length
                      ]!;
              setView(next);
              document.getElementById(`tab-${next}`)?.focus();
            }}
          >
            {viewLabels[tab]}
          </button>
        ))}
      </div>
      <LocalWorkspace
        view={view}
        onViewChange={setView}
        address={address}
        apiToken={apiToken}
        onApiTokenChange={(value) => {
          setApiToken(value);
          saveServerToken(localStorage, address, value);
          setResult(null);
        }}
        onAddressChange={(value) => {
          setAddress(value);
          setApiToken(readServerToken(localStorage, value));
          setResult(null);
          localStorage.setItem('serverAddress', value);
        }}
      />
      {view === 'records' && (
        <details className="connection">
          <summary>Проверка соединения с сервером</summary>
          <form onSubmit={check}>
            <button disabled={pending}>{pending ? 'Подключение…' : 'Проверить соединение'}</button>
          </form>
          <div className={result ? (result.ok ? 'result success' : 'result error') : 'result'}>
            <output aria-live="polite">{result?.text}</output>
          </div>
          <p className="hint">
            На телефоне используйте адрес компьютера в общей Wi-Fi сети или USB-подключение через
            adb reverse.
          </p>
        </details>
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
