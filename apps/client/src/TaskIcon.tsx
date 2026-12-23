export function TaskIcon({
  kind,
}: {
  kind:
    | 'calendar'
    | 'author'
    | 'contact'
    | 'done'
    | 'check'
    | 'task'
    | 'down'
    | 'back'
    | 'edit'
    | 'delete'
    | 'merge'
    | 'send'
    | 'circle'
    | 'hammer'
    | 'home'
    | 'search'
    | 'projects'
    | 'firm'
    | 'tag'
    | 'page'
    | 'records'
    | 'settings'
    | 'history'
    | 'hierarchy'
    | 'add';
}) {
  const paths = {
    history: 'M3 10a9 9 0 1 1 1.5 7M3 4.5V10h5.5M12 7.5V12l3.5 2',
    hierarchy:
      'M10 3h4q1.5 0 1.5 1.5v2Q15.5 8 14 8h-4Q8.5 8 8.5 6.5v-2Q8.5 3 10 3ZM12 8v4m-6.5 4v-2q0-2 2-2h9q2 0 2 2v2M8 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm13 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
    home: 'm3 10 9-7 9 7M5 9v12h5v-7h4v7h5V9',
    search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.8 4.2L21 21',
    projects: 'M3 7h6l2 3h10v11H3V7Zm0 0V4h7l2 3h9v3',
    firm: 'M4 21V3h12v18M16 10h4v11M2 21h20M8 7h4M8 11h4M8 15h4M8 21v-3h4v3',
    tag: 'm3 3 9 0 9 9-9 9-9-9V3Zm5 5h.01',
    page: 'M7 3h7l5 5v13H7V3Zm7 0v6h5M4 7v14m6-8h6m-6 4h6',
    records: 'M6 3h9l4 4v14H6V3Zm9 0v5h4M9 12h7M9 16h7',
    settings: 'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4v4m9 2v4M6 16v4',
    add: 'M12 5v14M5 12h14',
    calendar: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Zm3 10h2m4 0h2m-8 4h2',
    contact:
      'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM11 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM5 16.5a3.5 3 0 0 1 7 0M15 10h4m-4 4h3',
    author: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',
    done: 'm7 12 3 3 7-7M21 12a9 9 0 1 1-5-8',
    check: 'M5 5h14v14H5V5Zm3 7 3 3 5-6',
    task: 'M9 6h11M9 12h11M9 18h7M4 6h.01M4 12h.01M4 18h.01',
    down: 'm8 10 4 4 4-4',
    back: 'm14 6-6 6 6 6M8 12h13',
    edit: 'm15 4 5 5M4 20l1-6L16 3a2 2 0 0 1 5 5L10 19l-6 1Z',
    delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
    merge: 'M5 3v4a7 7 0 0 0 7 7m7-11v4a7 7 0 0 1-7 7v7m-4-4 4 4 4-4',
    send: 'm4 4 17 8-17 8 3-8-3-8Zm3 8h14',
    circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    hammer: 'm15 3 6 6-3 3-2-2-9 11-4-4 11-9-3-3 4-2Z',
  };
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[kind]} />
    </svg>
  );
}
