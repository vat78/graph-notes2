import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { directories, type AppView } from './directories';
import { TaskIcon } from './TaskIcon';
import { LocalWorkspace } from './LocalWorkspace';

const views = [
  'tasks',
  'checks',
  'calendar',
  'projects',
  'pages',
  'people',
  'firms',
  'tags',
  'settings',
] as const;
const viewLabels: Record<AppView, string> = {
  tasks: 'Задачи',
  checks: directories.checks.label,
  calendar: 'Календарь',
  projects: 'Проекты',
  people: directories.people.label,
  firms: directories.firms.label,
  tags: directories.tags.label,
  pages: directories.pages.label,
  settings: 'Настройки',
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
  settings: 'settings',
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
  const [syncSlot, setSyncSlot] = useState<HTMLDivElement | null>(null);
  const navigation = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (home)
      navigation.current?.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)?.focus();
    else if (view === 'search')
      document.querySelector<HTMLInputElement>('.search-controls input')?.focus();
    else heading.current?.focus();
  }, [view, home]);
  function openView(next: AppView) {
    if (narrow && home && next === 'projects') setProjectVisit((visit) => visit + 1);
    setView(next);
    setHome(false);
  }
  useEffect(() => {
    function search(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.code !== 'KeyK' ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector('dialog[open], .task-edit') ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )
        return;
      event.preventDefault();
      setView('search');
      setHome(false);
      document.querySelector<HTMLInputElement>('.search-controls input')?.focus();
    }
    window.addEventListener('keydown', search);
    return () => window.removeEventListener('keydown', search);
  }, []);
  function goHome() {
    setHome(true);
    // Also focus the list when Home is used again after resizing to a wide screen.
    navigation.current?.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)?.focus();
  }
  return (
    <main className="app-shell" data-home={home}>
      <nav ref={navigation} className="app-navigation" aria-label="Разделы приложения">
        <div className="app-navigation-header">
          <h2>
            <TaskIcon kind="records" />
            Мои заметки
          </h2>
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
            Поиск
            <kbd aria-hidden="true">{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
        </div>

        <ul>
          {views.map((item) => (
            <li key={item} className={item === 'settings' ? 'navigation-footer' : undefined}>
              {item === 'tasks' && <span className="navigation-group">Планирование</span>}
              {item === 'pages' && <span className="navigation-group">База знаний</span>}
              <button
                type="button"
                data-view={item}
                aria-current={view === item ? 'page' : undefined}
                onClick={() => openView(item)}
              >
                <TaskIcon kind={viewIcons[item]} />
                {viewLabels[item]}
              </button>
              {item === 'settings' && <div ref={setSyncSlot} />}
            </li>
          ))}
        </ul>
      </nav>
      <div className={`app-content${view === 'settings' ? ' settings-screen' : ' task-screen'}`}>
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
        <LocalWorkspace
          syncSlot={syncSlot}
          view={view}
          narrow={narrow}
          projectVisit={projectVisit}
          onViewChange={openView}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
