import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';

export function recordFeed(
  recordId: string,
  notes: Note[],
  types: NoteType[],
  references: NoteReference[],
): Note[] {
  const target = notes.find((note) => note.id === recordId && !note.deletedAt);
  const type = types.find((type) => type.id === target?.typeId && !type.deletedAt);
  if (!target || !type?.referenceable) return [];
  const children = new Map<string, string[]>();
  for (const note of notes) {
    if (note.deletedAt || note.typeId !== target.typeId || !type.hierarchical || !note.parentId)
      continue;
    const siblings = children.get(note.parentId) ?? [];
    siblings.push(note.id);
    children.set(note.parentId, siblings);
  }
  const tree = new Set<string>();
  const remaining = [recordId];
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
