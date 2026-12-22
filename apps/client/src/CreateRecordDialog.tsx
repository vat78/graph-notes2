import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TYPE_CHECK, TYPE_PAGE, TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { FieldValue, Note, NoteType } from '@my-notes/shared/notes';
import { ParentSelect } from './ParentSelect';
import { CheckFields, checkDraft } from './CheckFields';
import { ProjectColorField } from './ProjectColorField';
import { projectColors } from './project-colors';

export function CreateRecordDialog({
  parent,
  project = false,
  recordType,
  heading,
  initialTitle = '',
  notes,
  service,
  renderText,
  onSaved,
  onCancel,
}: {
  parent?: Note;
  project?: boolean;
  recordType?: NoteType;
  heading?: string;
  initialTitle?: string;
  notes: Note[];
  service: LocalNotes;
  renderText?: (props: {
    text: string;
    onChange: (value: string) => void;
    disabled: boolean;
    portalContainer: HTMLElement | null;
  }) => ReactNode;
  onSaved: (task: Note) => Promise<void>;
  onCancel: () => void;
}) {
  const isTask = !recordType || recordType.id === TYPE_TASK;
  const isHierarchical = recordType?.hierarchical ?? true;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [title, setTitle] = useState(initialTitle);
  const [due, setDue] = useState('');
  const [schedule, setSchedule] = useState(checkDraft);
  const [text, setText] = useState('');
  const [parentId, setParentId] = useState<string | null>(parent?.id ?? null);
  const [taskColor, setTaskColor] = useState<string>();
  const inheritedColor = useMemo(
    () => (isTask && parentId ? projectColors(notes).get(parentId) : undefined),
    [isTask, notes, parentId],
  );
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
    if (!node) return;
    node.showModal();
    setPortalContainer(node);
    return () => node.close();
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
          ...(recordType?.id === TYPE_CHECK ? schedule : {}),
          ...((recordType?.hierarchical ?? true) ? { parentId } : {}),
          ...(taskColor ? { taskColor } : {}),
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
            {isHierarchical && (
              <ParentSelect
                notes={notes}
                typeId={recordType?.id ?? TYPE_TASK}
                value={parentId}
                onChange={setParentId}
                disabled={saving || !!saved}
                label={isTask ? 'Родительская задача' : 'Родитель'}
                portalContainer={portalContainer}
              />
            )}
            {isTask && (
              <>
                <ProjectColorField
                  value={taskColor}
                  inheritedColor={inheritedColor}
                  onChange={setTaskColor}
                />
                <label>
                  Срок задачи
                  <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
                </label>
              </>
            )}
            {recordType?.id === TYPE_CHECK && (
              <CheckFields value={schedule} onChange={setSchedule} />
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
            {renderText ? (
              renderText({ text, onChange: setText, disabled: saving || !!saved, portalContainer })
            ) : (
              <label>
                {recordType?.id === TYPE_PAGE ? 'Текст страницы' : 'Описание'}
                <textarea rows={3} value={text} onChange={(event) => setText(event.target.value)} />
              </label>
            )}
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
