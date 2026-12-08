export function TaskIcon({
  kind,
}: {
  kind:
    | 'calendar'
    | 'author'
    | 'done'
    | 'task'
    | 'down'
    | 'back'
    | 'edit'
    | 'send'
    | 'circle'
    | 'hammer'
    | 'add';
}) {
  const paths = {
    add: 'M12 5v14M5 12h14',
    calendar: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Zm3 10h2m4 0h2m-8 4h2',
    author: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',
    done: 'm7 12 3 3 7-7M21 12a9 9 0 1 1-5-8',
    task: 'M9 6h11M9 12h11M9 18h7M4 6h.01M4 12h.01M4 18h.01',
    down: 'm8 10 4 4 4-4',
    back: 'm14 6-6 6 6 6M8 12h13',
    edit: 'm15 4 5 5M4 20l1-6L16 3a2 2 0 0 1 5 5L10 19l-6 1Z',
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
