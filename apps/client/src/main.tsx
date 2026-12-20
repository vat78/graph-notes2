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
  'people',
  'firms',
  'tags',
  'pages',
  'settings',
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
