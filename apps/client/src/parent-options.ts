import { TYPE_TASK } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';

export interface ParentOption {
  id: string;
  title: string;
  path: string;
  depth: number;
}

const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

function compareNotes(a: Note, b: Note) {
  return collator.compare(a.title ?? '', b.title ?? '') || a.id.localeCompare(b.id);
}

export function excludedParentIds(notes: readonly Note[], editingId?: string): Set<string> {
  const excluded = new Set<string>();
  if (!editingId) return excluded;
  const children = new Map<string, string[]>();
  for (const note of notes) {
    if (!note.parentId) continue;
    const siblings = children.get(note.parentId) ?? [];
    siblings.push(note.id);
    children.set(note.parentId, siblings);
  }
  const stack = [editingId];
  while (stack.length) {
    const id = stack.pop()!;
    if (excluded.has(id)) continue;
    excluded.add(id);
    for (const childId of children.get(id) ?? []) {
      if (!excluded.has(childId)) stack.push(childId);
    }
  }
  return excluded;
}

function buildPath(byId: ReadonlyMap<string, Note>, note: Note): string {
  const titles: string[] = [];
  const seen = new Set<string>();
  let current: Note | undefined = note;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.title) titles.unshift(current.title);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return titles.join(' / ');
}

export function parentNote(notes: readonly Note[], note: Note): Note | undefined {
  if (!note.parentId) return undefined;
  return notes.find((item) => item.id === note.parentId && !item.deletedAt);
}

export function parentPath(notes: readonly Note[], note: Note): string {
  const byId = new Map<string, Note>();
  for (const item of notes) {
    if (!item.deletedAt && item.typeId === note.typeId) byId.set(item.id, item);
  }
  return buildPath(byId, note);
}

export function parentOptions(
  notes: readonly Note[],
  typeId: string,
  editingId?: string,
  query = '',
): ParentOption[] {
  const excluded = excludedParentIds(notes, editingId);
  const candidates = notes.filter(
    (note) =>
      !note.deletedAt &&
      note.typeId === typeId &&
      !(note.typeId === TYPE_TASK && note.fieldValues['field-closed'] === true) &&
      !excluded.has(note.id) &&
      !!note.title,
  );
  const included = new Set(candidates.map((note) => note.id));
  const byId = new Map(
    notes
      .filter((note) => !note.deletedAt && note.typeId === typeId)
      .map((note) => [note.id, note]),
  );
  const children = new Map<string, Note[]>();
  for (const note of candidates) {
    if (!note.parentId || !included.has(note.parentId)) continue;
    const siblings = children.get(note.parentId) ?? [];
    siblings.push(note);
    children.set(note.parentId, siblings);
  }
  for (const siblings of children.values()) siblings.sort(compareNotes);

  const ordered: { note: Note; depth: number }[] = [];
  const visited = new Set<string>();
  const visit = (note: Note, depth: number) => {
    if (visited.has(note.id)) return;
    visited.add(note.id);
    ordered.push({ note, depth });
    for (const child of children.get(note.id) ?? []) visit(child, depth + 1);
  };
  const sorted = [...candidates].sort(compareNotes);
  for (const note of sorted) {
    if (!note.parentId || !included.has(note.parentId)) visit(note, 0);
  }
  // A partial sync can leave missing parents or cycles. Keep every candidate reachable.
  for (const note of sorted) {
    if (!visited.has(note.id)) visit(note, 0);
  }

  const search = query.trim().toLocaleLowerCase('ru');
  return ordered
    .filter(({ note }) => !search || note.title!.toLocaleLowerCase('ru').includes(search))
    .map(({ note, depth }) => ({
      id: note.id,
      title: note.title!,
      path: buildPath(byId, note),
      depth,
    }));
}
