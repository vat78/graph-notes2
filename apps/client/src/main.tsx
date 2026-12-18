import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { isHealthResponse } from '@my-notes/shared/health';
import './style.css';
import { directories, type AppView } from './directories';
import { TaskIcon } from './TaskIcon';
import { LocalWorkspace } from './LocalWorkspace';
import { readServerToken, saveServerToken, serverRequest } from './server-connection';

const views = [
  'tasks',
  'checks',
  'calendar',
  'projects',
  'people',
  'firms',
  'tags',
  'pages',
  'records',
] as const;
const viewLabels: Record<AppView, string> = {
  tasks: 'Список задач',
  checks: directories.checks.label,
  calendar: 'Календарь',
  projects: 'Проекты',
  people: directories.people.label,
  firms: directories.firms.label,
  tags: directories.tags.label,
  pages: directories.pages.label,
  records: 'Записи',
  search: 'Полнотекстовый поиск',
};

const viewIcons = {
  tasks: 'task',
  checks: 'check',
  calendar: 'calendar',
  projects: 'projects',
  people: 'author',
  firms: 'firm',
  tags: 'tag',
  pages: 'page',
  records: 'records',
} as const;

const narrowScreen = window.matchMedia('(max-width: 859px)');

function subscribeToScreenWidth(onChange: () => void) {
  narrowScreen.addEventListener('change', onChange);
  return () => narrowScreen.removeEventListener('change', onChange);
}

function isNarrowScreen() {
  return narrowScreen.matches;
}

function App() {
  const [view, setView] = useState<AppView>('tasks');
  const [home, setHome] = useState(isNarrowScreen);
  const narrow = useSyncExternalStore(subscribeToScreenWidth, isNarrowScreen);
  const [projectVisit, setProjectVisit] = useState(0);
  const navigation = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (home)
      navigation.current?.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)?.focus();
    else heading.current?.focus();
  }, [view, home]);
  function openView(next: AppView) {
    if (narrow && home && next === 'projects') setProjectVisit((visit) => visit + 1);
    setView(next);
    setHome(false);
  }
  function goHome() {
    setHome(true);
    // Also focus the list when Home is used again after resizing to a wide screen.
    navigation.current?.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)?.focus();
  }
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
    <main className="app-shell" data-home={home}>
      <nav ref={navigation} className="app-navigation" aria-label="Разделы приложения">
        <div className="app-navigation-header">
          <h2>Мои заметки</h2>
          <button
            type="button"
            className="navigation-search"
            data-view="search"
            aria-label={viewLabels.search}
            aria-current={view === 'search' ? 'page' : undefined}
            title={viewLabels.search}
            onClick={() => openView('search')}
          >
            <TaskIcon kind="search" />
          </button>
        </div>
        <p className="navigation-hint">Выберите раздел</p>
        <ul>
          {views.map((item) => (
            <li key={item}>
              <button
                type="button"
                data-view={item}
                aria-current={view === item ? 'page' : undefined}
                onClick={() => openView(item)}
              >
                <TaskIcon kind={viewIcons[item]} />
                {viewLabels[item]}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className={`app-content${view !== 'records' ? ' task-screen' : ' records-screen'}`}>
        <header className="app-header">
          <button
            type="button"
            className="task-icon-button home-button"
            aria-label="Домой"
            title="Домой"
            onClick={goHome}
          >
            <TaskIcon kind="home" />
          </button>
          <h1 ref={heading} tabIndex={-1}>
            {viewLabels[view]}
          </h1>
        </header>
        {view === 'records' && (
          <>
            <p>Записи сохраняются на устройстве и доступны без связи с сервером.</p>
            <p className="platform">
              Клиент: {Capacitor.getPlatform() === 'android' ? 'Android' : 'браузер'}
            </p>
          </>
        )}
        <LocalWorkspace
          view={view}
          narrow={narrow}
          projectVisit={projectVisit}
          onViewChange={openView}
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
              <button disabled={pending}>
                {pending ? 'Подключение…' : 'Проверить соединение'}
              </button>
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
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
