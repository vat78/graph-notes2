import type { ComponentProps } from 'react';
import { TYPE_CHECK, TYPE_PAGE, TYPE_TASK } from '@my-notes/shared/local-notes';
import type { NoteType } from '@my-notes/shared/notes';
import { TaskIcon } from './TaskIcon';

const icons = new Map<string, ComponentProps<typeof TaskIcon>['kind']>([
  [TYPE_TASK, 'task'],
  [TYPE_PAGE, 'page'],
  [TYPE_CHECK, 'check'],
  ['type-person', 'author'],
  ['type-contact', 'contact'],
  ['type-firm', 'firm'],
  ['type-tag', 'tag'],
]);

export function RecordTypeIcon({ type }: { type?: NoteType }) {
  if (!type) return null;
  const kind = icons.get(type.id);
  if (kind) return <TaskIcon kind={kind} />;
  return type.icon ? <span aria-hidden="true">{type.icon}</span> : <TaskIcon kind="records" />;
}
