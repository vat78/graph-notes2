import { useId, useLayoutEffect, useRef, useState } from 'react';
import { TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { FieldValue, Note, NoteType } from '@my-notes/shared/notes';

export function CreateRecordDialog({
  parent,
  project = false,
  recordType,
  heading,
  initialTitle = '',
  service,
  onSaved,
  onCancel,
}: {
  parent?: Note;
  project?: boolean;
  recordType?: NoteType;
  heading?: string;
  initialTitle?: string;
  service: LocalNotes;
  onSaved: (task: Note) => Promise<void>;
  onCancel: () => void;
}) {
  const isTask = !recordType || recordType.id === TYPE_TASK;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [title, setTitle] = useState(initialTitle);
  const [due, setDue] = useState('');
  const [text, setText] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, FieldValue>>({});
  const extraFields = recordType?.fields.filter(
    (field) => !isTask || !['field-closed', 'field-due-date'].includes(field.id),
  );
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
      const record =
        saved ??
        (await service.saveNote({
          typeId: recordType?.id ?? TYPE_TASK,
          title,
          text,
          textFormat: 'plain',
          ...((recordType?.hierarchical ?? true) ? { parentId: parent?.id ?? null } : {}),
          fieldValues: {
            ...fieldValues,
            ...(isTask
              ? {
                  'field-closed': false,
                  ...(due ? { 'field-due-date': due } : {}),
                }
              : {}),
          },
        }));
      setSaved(record);
      await onSaved(record);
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
        event.stopPropagation();
        if (!saving) onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }}
      >
        <header>
          <h2 id={titleId}>
            {heading ?? (parent ? 'Новая подзадача' : project ? 'Новый проект' : 'Новая задача')}
          </h2>
        </header>
        <div className="note-edit-body">
          {parent && <p className="hint">Родитель: {parent.title}</p>}
          <fieldset disabled={saving || !!saved}>
            <label>
              {isTask ? 'Название задачи' : 'Название'}
              <input
                required
                autoFocus
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            {isTask && (
              <label>
                Срок задачи
                <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
              </label>
            )}
            {extraFields?.map((field) => (
              <label key={field.id}>
                {field.name}
                {field.required ? ' *' : ''}
                {field.valueType === 'boolean' ? (
                  <select
                    value={String(fieldValues[field.id] ?? field.defaultValue ?? '')}
                    onChange={(event) => {
                      const next = { ...fieldValues };
                      if (event.target.value === '') delete next[field.id];
                      else next[field.id] = event.target.value === 'true';
                      setFieldValues(next);
                    }}
                  >
                    <option value="">Не задано</option>
                    <option value="false">Нет</option>
                    <option value="true">Да</option>
                  </select>
                ) : (
                  <input
                    type={
                      field.valueType === 'date'
                        ? 'date'
                        : field.valueType === 'number'
                          ? 'number'
                          : 'text'
                    }
                    step={field.valueType === 'number' ? 'any' : undefined}
                    required={field.required && field.defaultValue === undefined}
                    placeholder={
                      field.valueType === 'datetime'
                        ? '2026-12-08T12:00:00+03:00'
                        : field.defaultValue === undefined
                          ? ''
                          : `По умолчанию: ${field.defaultValue}`
                    }
                    value={String(fieldValues[field.id] ?? '')}
                    onChange={(event) => {
                      const next = { ...fieldValues };
                      if (event.target.value === '') delete next[field.id];
                      else
                        next[field.id] =
                          field.valueType === 'number'
                            ? Number(event.target.value)
                            : event.target.value;
                      setFieldValues(next);
                    }}
                  />
                )}
              </label>
            ))}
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
              {saved ? `Запись сохранена. Не удалось обновить список: ${error}` : error}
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
