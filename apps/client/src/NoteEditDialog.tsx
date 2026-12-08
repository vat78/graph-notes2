import { useLayoutEffect, useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { ReferenceEditor } from './ReferenceEditor';

export function NoteEditDialog({
  note,
  notes,
  types,
  service,
  onSaved,
  onRefresh,
  onCancel,
}: {
  note: Note;
  notes: Note[];
  types: NoteType[];
  service: LocalNotes;
  onSaved: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [text, setText] = useState(note.text);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    setPortalContainer(node);
    const frame = requestAnimationFrame(() =>
      node.querySelector<HTMLElement>('[contenteditable="true"]')?.focus(),
    );
    return () => {
      cancelAnimationFrame(frame);
      node.close();
    };
  }, []);
  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (!saved) {
        await service.saveNote({ ...note, text }, note.id, note);
        setSaved(true);
      }
      await onSaved();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message);
      try {
        await onRefresh();
      } catch (refreshError) {
        setError(`${message} Не удалось обновить данные: ${String(refreshError)}`);
      }
    } finally {
      setSaving(false);
    }
  }
  return (
    <dialog
      className="note-edit-dialog"
      ref={dialog}
      aria-labelledby="note-edit-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <header>
          <h2 id="note-edit-title">Редактирование заметки</h2>
        </header>
        <div className="note-edit-body">
          <ReferenceEditor
            text={text}
            format={note.textFormat}
            notes={notes}
            types={types}
            service={service}
            onRefresh={onRefresh}
            onChange={setText}
            compact
            label="Текст заметки"
            disabled={saving || saved}
            portalContainer={portalContainer}
            onSubmit={() => void save()}
          />
          {error && (
            <p className="task-detail-error" role="alert">
              {saved ? `Заметка сохранена. Не удалось обновить ленту: ${error}` : error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" className="secondary" disabled={saving} onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" disabled={saving}>
            {saved ? 'Обновить ленту' : 'Сохранить заметку'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
