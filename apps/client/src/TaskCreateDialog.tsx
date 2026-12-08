import { useId, useLayoutEffect, useRef, useState } from 'react';
import { TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';

export function TaskCreateDialog({
  parent,
  project = false,
  service,
  onSaved,
  onCancel,
}: {
  parent?: Note;
  project?: boolean;
  service: LocalNotes;
  onSaved: (task: Note) => Promise<void>;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Note>();
  const pending = useRef(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  async function save() {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      const task =
        saved ??
        (await service.saveNote({
          typeId: TYPE_TASK,
          title,
          text,
          textFormat: 'plain',
          parentId: parent?.id ?? null,
          fieldValues: {
            'field-closed': false,
            ...(due ? { 'field-due-date': due } : {}),
          },
        }));
      setSaved(task);
      await onSaved(task);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <dialog
      className="note-edit-dialog task-create-dialog"
      ref={dialog}
      aria-labelledby={titleId}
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
          <h2 id={titleId}>
            {parent ? 'Новая подзадача' : project ? 'Новый проект' : 'Новая задача'}
          </h2>
        </header>
        <div className="note-edit-body">
          {parent && <p className="hint">Родитель: {parent.title}</p>}
          <fieldset disabled={saving || !!saved}>
            <label>
              Название задачи
              <input
                required
                autoFocus
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label>
              Срок задачи
              <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
            </label>
            <label>
              Описание
              <textarea
                aria-label="Описание"
                rows={3}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
          </fieldset>
          {error && (
            <p className="task-detail-error" role="alert">
              {saved ? `Задача сохранена. Не удалось обновить список: ${error}` : error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" className="secondary" disabled={saving} onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" disabled={saving}>
            {saved ? 'Обновить список' : 'Создать'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
