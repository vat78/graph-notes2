import { TYPE_TASK } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';

export function taskFeed(
  taskId: string,
  notes: Note[],
  types: NoteType[],
  references: NoteReference[],
): Note[] {
  const children = new Map<string, string[]>();
  for (const note of notes) {
    if (note.deletedAt || note.typeId !== TYPE_TASK || !note.parentId) continue;
    const siblings = children.get(note.parentId) ?? [];
    siblings.push(note.id);
    children.set(note.parentId, siblings);
  }
  const tree = new Set<string>();
  const remaining = [taskId];
  while (remaining.length) {
    const id = remaining.pop()!;
    if (tree.has(id)) continue;
    tree.add(id);
    remaining.push(...(children.get(id) ?? []));
  }
  const sources = new Set(
    references.filter((ref) => tree.has(ref.targetId)).map((ref) => ref.sourceId),
  );
  const allowedTypes = new Set(
    types.filter((type) => !type.deletedAt && !type.referenceable).map((type) => type.id),
  );
  return notes
    .filter((note) => !note.deletedAt && sources.has(note.id) && allowedTypes.has(note.typeId))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || a.id.localeCompare(b.id));
}
