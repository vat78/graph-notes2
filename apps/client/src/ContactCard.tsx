import { useLayoutEffect, useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { RecordDetail } from './RecordDetail';
import { recordFeed } from './record-feed';
import { emptyTaskComposer } from './task-composer';
import { useLinkedNoteComposers } from './use-linked-note-composers';

export function ContactCard({
  contact,
  notes,
  types,
  references,
  service,
  onChange,
  onClose,
  onOpen,
}: {
  contact: Note;
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onClose: () => void;
  onOpen: (note: Note) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDialogElement | null>(null);
  const { composers, dispatch, send } = useLinkedNoteComposers(service, onChange);
  const composer = composers[contact.id] ?? emptyTaskComposer;
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    setPortalContainer(node);
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLButtonElement>('.task-back')?.focus();
  }, [contact.id]);
  return (
    <dialog
      ref={dialog}
      className="contact-card"
      aria-label={`Контакт: ${contact.title}`}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <RecordDetail
        key={contact.id}
        record={contact}
        feed={recordFeed(contact.id, notes, types, references)}
        notes={notes}
        types={types}
        references={references}
        service={service}
        onChange={onChange}
        onBack={onClose}
        backLabel="Закрыть карточку контакта"
        portalContainer={portalContainer}
        period={composer.period}
        onPeriodChange={(period) => dispatch({ type: 'period', taskId: contact.id, period })}
        text={composer.text}
        composerVersion={composer.version}
        sending={composer.sending}
        sendError={composer.error}
        onTextChange={(text) => dispatch({ type: 'edit', taskId: contact.id, text })}
        onSend={(period) => send(contact.id, composer.text, period)}
        onOpenReference={onOpen}
      />
    </dialog>
  );
}
