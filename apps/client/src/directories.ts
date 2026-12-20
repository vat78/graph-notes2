import type { Note } from '@my-notes/shared/notes';
import { TYPE_CHECK, TYPE_PAGE } from '@my-notes/shared/local-notes';

export const directories = {
  people: {
    label: 'Люди',
    typeIds: ['type-person'],
    hierarchical: false,
    searchLabel: 'Поиск по имени',
    backLabel: 'К списку людей',
    placeholder: 'Выберите человека',
    createLabel: 'Добавить человека',
    createTitle: 'Новый человек',
    childLabel: '',
  },
  firms: {
    label: 'Фирмы',
    typeIds: ['type-firm'],
    hierarchical: true,
    searchLabel: 'Поиск фирмы',
    backLabel: 'К списку фирм',
    placeholder: 'Выберите фирму',
    createLabel: 'Добавить фирму',
    createTitle: 'Новая фирма',
    childLabel: 'Добавить подразделение',
  },
  tags: {
    label: 'Теги',
    typeIds: ['type-tag'],
    hierarchical: true,
    searchLabel: 'Поиск тега',
    backLabel: 'К списку тегов',
    placeholder: 'Выберите тег',
    createLabel: 'Добавить тег',
    createTitle: 'Новый тег',
    childLabel: 'Добавить вложенный тег',
  },
  pages: {
    label: 'Страницы',
    typeIds: [TYPE_PAGE],
    hierarchical: false,
    searchLabel: 'Поиск страницы',
    backLabel: 'К списку страниц',
    placeholder: 'Выберите страницу',
    createLabel: 'Добавить страницу',
    createTitle: 'Новая страница',
    createTextLabel: 'Текст страницы',
    childLabel: '',
  },
  checks: {
    label: 'Чек-листы',
    typeIds: [TYPE_CHECK],
    hierarchical: false,
    searchLabel: 'Поиск проверки',
    backLabel: 'К списку проверок',
    placeholder: 'Выберите проверку',
    createLabel: 'Добавить проверку',
    createTitle: 'Новая проверка',
    createTextLabel: 'Описание проверки',
    childLabel: '',
  },
} as const;

export type DirectoryView = keyof typeof directories;
export type AppView = 'tasks' | 'projects' | DirectoryView | 'settings' | 'calendar' | 'search';

export function isDirectoryView(view: AppView): view is DirectoryView {
  return Object.hasOwn(directories, view);
}

export interface RecordBranch {
  note: Note;
  children: RecordBranch[];
}

const alphabet = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

export function directoryTree(
  notes: Note[],
  typeIds: readonly string[],
  hierarchical: boolean,
  query: string,
): RecordBranch[] {
  const records = notes
    .filter((note) => !note.deletedAt && typeIds.includes(note.typeId))
    .sort((a, b) => alphabet.compare(a.title ?? '', b.title ?? '') || a.id.localeCompare(b.id));
  const search = query.trim().toLocaleLowerCase('ru');
  const matches = records.filter((note) =>
    (note.title ?? '').toLocaleLowerCase('ru').includes(search),
  );
  if (!hierarchical) return matches.map((note) => ({ note, children: [] }));
  const byId = new Map(records.map((note) => [note.id, note]));
  const included = new Set<string>();
  for (const match of matches) {
    let note: Note | undefined = match;
    while (note && !included.has(note.id)) {
      included.add(note.id);
      note = note.parentId ? byId.get(note.parentId) : undefined;
    }
  }
  const visible = records.filter((note) => included.has(note.id));
  const children = new Map<string, Note[]>();
  for (const note of visible) {
    if (!note.parentId || !included.has(note.parentId)) continue;
    const siblings = children.get(note.parentId) ?? [];
    siblings.push(note);
    children.set(note.parentId, siblings);
  }
  const visited = new Set<string>();
  function branch(note: Note): RecordBranch {
    visited.add(note.id);
    const descendants: RecordBranch[] = [];
    for (const child of children.get(note.id) ?? [])
      if (!visited.has(child.id)) descendants.push(branch(child));
    return { note, children: descendants };
  }
  const roots = visible
    .filter((note) => !note.parentId || !included.has(note.parentId))
    .map(branch);
  // Keep partially synchronized records with unavailable parents or cycles reachable.
  for (const note of visible) if (!visited.has(note.id)) roots.push(branch(note));
  return roots;
}
