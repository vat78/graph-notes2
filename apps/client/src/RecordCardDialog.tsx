import { useLayoutEffect, useRef, useState } from 'react';
import { TYPE_NOTE, TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { CreateRecordDialog } from './CreateRecordDialog';
import { RecordDetail } from './RecordDetail';
import { directories } from './directories';
import { recordFeed } from './record-feed';
import { emptyTaskComposer } from './task-composer';
import type { useLinkedNoteComposers } from './use-linked-note-composers';

export function RecordCardDialog({
  record,
  notes,
  types,
  references,
  service,
  linkedNotes: { composers, dispatch, send },
  onChange,
  onClose,
  onOpen,
}: {
  record: Note;
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  linkedNotes: ReturnType<typeof useLinkedNoteComposers>;
  onChange: () => Promise<void>;
  onClose: () => void;
  onOpen: (note: Note) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDialogElement | null>(null);
  const [creating, setCreating] = useState(false);
  const composer = composers[record.id] ?? emptyTaskComposer;
  const recordType = types.find((type) => type.id === record.typeId);
  const childDirectory = Object.values(directories).find(
    (directory) => directory.hierarchical && directory.typeIds.some((id) => id === record.typeId),
  );
  const canCreateChild =
    recordType?.hierarchical && (record.typeId === TYPE_TASK || childDirectory);
  const isContact = record.typeId === 'type-contact';
  const label = record.title ?? (record.typeId === TYPE_NOTE ? 'Заметка' : 'Запись');
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    setPortalContainer(node);
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLButtonElement>('.task-back')?.focus();
  }, [record.id]);
  return (
    <dialog
      ref={dialog}
      className="record-card-dialog"
      aria-label={isContact ? `Контакт: ${label}` : label}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      {creating && recordType && (
        <CreateRecordDialog
          parent={record}
          recordType={recordType}
          heading={childDirectory?.createTitle}
          notes={notes}
          service={service}
          onCancel={() => setCreating(false)}
          onSaved={async (child) => {
            await onChange();
            setCreating(false);
            onOpen(child);
          }}
        />
      )}
      <RecordDetail
        key={record.id}
        record={record}
        feed={recordFeed(record.id, notes, types, references)}
        notes={notes}
        types={types}
        references={references}
        service={service}
        onChange={onChange}
        onBack={onClose}
        backLabel={isContact ? 'Закрыть карточку контакта' : 'Закрыть карточку'}
        childLabel={childDirectory?.childLabel}
        onCreateSubtask={canCreateChild ? () => setCreating(true) : undefined}
        portalContainer={portalContainer}
        period={composer.period}
        onPeriodChange={(period) => dispatch({ type: 'period', taskId: record.id, period })}
        text={composer.text}
        composerVersion={composer.version}
        sending={composer.sending}
        sendError={composer.error}
        onTextChange={(text) => dispatch({ type: 'edit', taskId: record.id, text })}
        onSend={(period) => send(record.id, composer.text, period)}
        onOpenReference={onOpen}
      />
    </dialog>
  );
}
