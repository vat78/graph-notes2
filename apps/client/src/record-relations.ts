import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { TYPE_CHECK, TYPE_PAGE, TYPE_TECHNICAL, TYPE_USER } from '@my-notes/shared/local-notes';

const labels: Record<string, string> = {
  [TYPE_PAGE]: 'Страницы',
  'type-task': 'Задачи',
  [TYPE_CHECK]: 'Проверки',
  'type-person': 'Люди',
  'type-contact': 'Контакты',
  'type-firm': 'Фирмы',
  'type-tag': 'Теги',
};
const alphabet = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });
const typeOrder = new Map(Object.keys(labels).map((id, index) => [id, index]));

export function recordRelations(
  record: Note,
  feed: Note[],
  notes: Note[],
  types: NoteType[],
  references: NoteReference[],
) {
  const referenceTypes = types
    .filter((type) => type.referenceable && !type.deletedAt && type.id !== TYPE_USER)
    .sort(
      (a, b) =>
        (typeOrder.get(a.id) ?? typeOrder.size) - (typeOrder.get(b.id) ?? typeOrder.size) ||
        alphabet.compare(a.name, b.name) ||
        a.id.localeCompare(b.id),
    );
  const currentType = referenceTypes.find((type) => type.id === record.typeId);
  const available = new Set(referenceTypes.map((type) => type.id));
  const candidates = notes
    .filter((note) => !note.deletedAt && note.id !== record.id && available.has(note.typeId))
    .sort((a, b) => alphabet.compare(a.title ?? '', b.title ?? '') || a.id.localeCompare(b.id));
  const direct = new Set(
    references.filter((ref) => ref.sourceId === record.id).map((ref) => ref.targetId),
  );
  const incoming = new Set(
    references.filter((ref) => ref.targetId === record.id).map((ref) => ref.sourceId),
  );
  // Audit entries quote old descriptions as plain text, including removed links.
  const sources = new Set(
    feed.filter((note) => !note.deletedAt && note.typeId !== TYPE_TECHNICAL).map((note) => note.id),
  );
  const indirect = new Set(
    references.filter((ref) => sources.has(ref.sourceId)).map((ref) => ref.targetId),
  );
  return {
    children: currentType?.hierarchical
      ? candidates.filter((note) => note.typeId === record.typeId && note.parentId === record.id)
      : [],
    types: referenceTypes.map((type) => ({
      type,
      label: labels[type.id] ?? type.name,
      direct: candidates.filter((note) => note.typeId === type.id && direct.has(note.id)),
      incoming: candidates.filter(
        (note) => note.typeId === type.id && !direct.has(note.id) && incoming.has(note.id),
      ),
      indirect: candidates.filter(
        (note) =>
          note.typeId === type.id &&
          !direct.has(note.id) &&
          !incoming.has(note.id) &&
          indirect.has(note.id),
      ),
    })),
  };
}
