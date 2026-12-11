import { useCurrentTime } from './use-current-time';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  TYPE_USER,
  defaultNoteStart,
  TYPE_TASK,
  TYPE_TECHNICAL,
  type LocalNotes,
  type NoteInput,
} from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { DEMO_USER } from '@my-notes/shared/local-notes';
import { ReferenceText } from './ReferenceText';
import { taskDueDate } from './task-list';
import { TaskIcon } from './TaskIcon';
import { ReferenceEditor } from './ReferenceEditor';
import { NoteTimeFields } from './NoteTimeFields';
import { noteTimeLabel, type NotePeriod } from './note-time';
import { NoteEditDialog } from './NoteEditDialog';
import { ParentSelect } from './ParentSelect';
import { parentNote, parentPath } from './parent-options';

function messageInk(color: string) {
  const rgb = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255);
  const [r, g, b] = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.4 ? '#172e35' : light > 0.179 ? '#000000' : '#ffffff';
}

export function RecordDetail({
  record,
  feed,
  notes,
  types,
  service,
  onChange,
  onRecordSaved,
  onBack,
  onCreateSubtask,
  backLabel = 'К списку задач',
  childLabel = 'Добавить подзадачу',
  onOpenReference,
  text,
  onTextChange,
  composerVersion,
  sending,
  sendError,
  onSend,
  period,
  onPeriodChange,
}: {
  record: Note;
  feed: Note[];
  notes: Note[];
  types: NoteType[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onRecordSaved?: (saved: Note) => void;
  onBack: () => void;
  onCreateSubtask?: () => void;
  backLabel?: string;
  childLabel?: string;
  onOpenReference: (note: Note) => void;
  text: string;
  onTextChange: (text: string) => void;
  composerVersion: number;
  sending: boolean;
  sendError: string;
  period?: NotePeriod;
  onPeriodChange: (period: NotePeriod) => void;
  onSend: (period: NotePeriod) => Promise<boolean>;
}) {
  const end = useCurrentTime();
  const notePeriod = period ?? { timestamp: end, startedAt: defaultNoteStart(notes, end) };
  const isTask = record.typeId === TYPE_TASK;
  const isHierarchical = types.find((type) => type.id === record.typeId)?.hierarchical ?? false;
  const editLabel = isTask ? 'Редактировать задачу' : 'Редактировать запись';
  const descriptionLabel = isTask ? 'Описание задачи' : 'Описание записи';
  const titleLabel = isTask ? 'Название задачи' : 'Название';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editingNote, setEditingNote] = useState<Note>();
  const [showTechnical, setShowTechnical] = useState(false);
  const visibleFeed = showTechnical ? feed : feed.filter((note) => note.typeId !== TYPE_TECHNICAL);
  const [editBase, setEditBase] = useState(record);
  const [title, setTitle] = useState(record.title ?? '');
  const [description, setDescription] = useState(record.text);
  const [due, setDue] = useState(taskDueDate(record) ?? '');
  const [closed, setClosed] = useState(record.fieldValues['field-closed'] === true);
  const [parentId, setParentId] = useState<string | null>(record.parentId ?? null);
  const composer = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const followEnd = useRef(true);
  const lastMessageId = visibleFeed.at(-1)?.id;
  useLayoutEffect(() => {
    if (followEnd.current && messages.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [lastMessageId, showTechnical]);
  useLayoutEffect(() => {
    const node = messages.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (followEnd.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const completed = record.fieldValues['field-closed'] === true;
  const author = notes.find(
    (note) => note.id === record.authorId && note.typeId === TYPE_USER && !note.deletedAt,
  );
  const parent = parentNote(notes, record);
  const parentType = parent ? types.find((type) => type.id === parent.typeId) : undefined;
  async function updateRecord(values: {
    title: string;
    description: string;
    due: string;
    closed: boolean;
    parentId: string | null;
  }) {
    setSaving(true);
    setError('');
    try {
      const current = editing ? editBase : record;
      const fieldValues = { ...current.fieldValues };
      if (isTask) {
        fieldValues['field-closed'] = values.closed;
        if (values.due) fieldValues['field-due-date'] = values.due;
        else delete fieldValues['field-due-date'];
      }
      const input: NoteInput = {
        typeId: current.typeId,
        title: values.title,
        text: values.description,
        textFormat: current.textFormat,
        timestamp: current.timestamp,
        ...(isHierarchical ? { parentId: values.parentId } : {}),
        fieldValues,
      };
      const saved = await service.saveNote(input, current.id, current);
      await onChange();
      onRecordSaved?.(saved);
      setEditing(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      void onChange().catch((refreshError) =>
        setError(`Не удалось обновить данные: ${String(refreshError)}`),
      );
    } finally {
      setSaving(false);
    }
  }
  async function send() {
    if (sending || !text.trim()) return;
    setError('');
    followEnd.current = true;
    if (await onSend(notePeriod)) {
      requestAnimationFrame(() =>
        composer.current
          ?.querySelector<HTMLElement>('[contenteditable="true"]')
          ?.focus({ preventScroll: true }),
      );
    }
  }
  return (
    <section
      className="task-conversation"
      aria-label={`${isTask ? 'Задача' : 'Запись'}: ${record.title}`}
    >
      <header className="task-detail-header" id={`note-${record.id}`}>
        <button
          className="task-icon-button task-back"
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          title={backLabel}
        >
          <TaskIcon kind="back" />
        </button>
        <div className="task-detail-heading">
          <div className="task-detail-title">
            {isTask && (
              <button
                type="button"
                className="task-icon-button task-status"
                disabled={saving || sending || editing}
                aria-label="Задача завершена"
                aria-pressed={completed}
                title={completed ? 'Возобновить задачу' : 'Завершить задачу'}
                onClick={() =>
                  void updateRecord({
                    title: record.title ?? '',
                    description: record.text,
                    due: taskDueDate(record) ?? '',
                    closed: !completed,
                    parentId: record.parentId ?? null,
                  })
                }
              >
                <TaskIcon kind={completed ? 'done' : 'circle'} />
              </button>
            )}
            <h2>{record.title}</h2>
          </div>
          <div className="task-detail-meta">
            {parent && (
              <span className="task-detail-parent">
                Родитель:{' '}
                <a
                  className="note-reference"
                  href={`#note-${parent.id}`}
                  title={parentPath(notes, parent)}
                  onClick={(event) => {
                    event.preventDefault();
                    onOpenReference(parent);
                  }}
                >
                  {parentType?.icon && <span aria-hidden="true">{parentType.icon}</span>}
                  {parentType?.icon ? '\u00a0' : null}
                  {parent.title ?? 'Без названия'}
                </a>
              </span>
            )}
            <span>Автор: {author?.title ?? 'Недоступный автор'}</span>
            {isTask && (
              <span>
                Срок:{' '}
                {taskDueDate(record) ? (
                  <time dateTime={taskDueDate(record)}>
                    {taskDueDate(record)!.split('-').reverse().join('.')}
                  </time>
                ) : (
                  'Без даты'
                )}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="task-icon-button"
          aria-label={editLabel}
          title={editLabel}
          disabled={saving || sending}
          onClick={() => {
            setTitle(record.title ?? '');
            setDescription(record.text);
            setEditBase(record);
            setDue(taskDueDate(record) ?? '');
            setClosed(completed);
            setParentId(record.parentId ?? null);
            setError('');
            setEditing(true);
          }}
        >
          <TaskIcon kind="edit" />
        </button>
      </header>
      {!editing && record.text && (
        <section className="task-description" aria-label={descriptionLabel}>
          <ReferenceText
            text={record.text}
            format={record.textFormat}
            notes={notes}
            types={types}
            onNavigate={onOpenReference}
          />
        </section>
      )}
      <div className="task-detail-actions">
        {onCreateSubtask && (
          <button type="button" className="secondary" onClick={onCreateSubtask} disabled={saving}>
            <TaskIcon kind="add" />
            {childLabel}
          </button>
        )}
        <button
          type="button"
          className="task-icon-button task-technical-filter"
          aria-label="Показывать технические заметки"
          title={showTechnical ? 'Скрыть технические заметки' : 'Показать технические заметки'}
          aria-pressed={showTechnical}
          onClick={() => setShowTechnical(!showTechnical)}
        >
          <TaskIcon kind="hammer" />
        </button>
      </div>
      {editing && (
        <form
          className="task-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void updateRecord({ title, description, due, closed, parentId });
          }}
        >
          <fieldset disabled={saving || sending}>
            <legend>{isTask ? 'Редактирование задачи' : 'Редактирование записи'}</legend>
            <label>
              {titleLabel}
              <input
                aria-label={titleLabel}
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            {isHierarchical && (
              <ParentSelect
                notes={notes}
                typeId={record.typeId}
                value={parentId}
                excludeId={record.id}
                onChange={setParentId}
                disabled={saving || sending}
                label={isTask ? 'Родительская задача' : 'Родитель'}
              />
            )}
            <div className="reference-editor-field">
              <span>{descriptionLabel}</span>
              <ReferenceEditor
                text={description}
                format={editBase.textFormat}
                notes={notes}
                types={types}
                service={service}
                onRefresh={onChange}
                onChange={setDescription}
                compact
                label={descriptionLabel}
                disabled={saving || sending}
              />
            </div>
            {isTask && (
              <>
                <label>
                  Срок
                  <input
                    aria-label="Срок задачи"
                    type="date"
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={closed}
                    onChange={(event) => setClosed(event.target.checked)}
                  />
                  Завершена
                </label>
              </>
            )}
            <div className="task-edit-actions">
              <button type="submit">{isTask ? 'Сохранить задачу' : 'Сохранить запись'}</button>
              <button type="button" className="secondary" onClick={() => setEditing(false)}>
                Отмена
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {(error || sendError) && (
        <p className="task-detail-error" role="alert">
          {error || sendError}
        </p>
      )}
      <div
        className="task-messages"
        ref={messages}
        onScroll={() => {
          const node = messages.current;
          if (node) followEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
        }}
      >
        {visibleFeed.length ? (
          <ol aria-label="Связанные заметки">
            {visibleFeed.map((note) => {
              const type = types.find((type) => type.id === note.typeId)!;
              return (
                <li
                  key={note.id}
                  id={`message-${note.id}`}
                  className={
                    note.authorId === DEMO_USER ? 'task-message task-message-own' : 'task-message'
                  }
                  style={{ backgroundColor: type.color, color: messageInk(type.color) }}
                >
                  {note.typeId !== TYPE_TECHNICAL && (
                    <button
                      type="button"
                      className="task-message-edit"
                      aria-label="Редактировать заметку"
                      title="Редактировать заметку"
                      onClick={() => setEditingNote(note)}
                    />
                  )}
                  <div className="task-message-content">
                    <ReferenceText
                      text={note.text}
                      format={note.textFormat}
                      notes={notes}
                      types={types}
                      onNavigate={onOpenReference}
                    />
                    <time className="task-message-time" dateTime={note.timestamp}>
                      {noteTimeLabel(note)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="task-feed-empty">
            {feed.length ? 'Нет заметок для отображения' : 'Заметок пока нет'}
          </p>
        )}
      </div>
      <details className="task-composer-time">
        <summary>Время заметки</summary>
        <NoteTimeFields value={notePeriod} onChange={onPeriodChange} disabled={sending} />
      </details>
      <form
        className="task-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="task-composer-editor" ref={composer}>
          <ReferenceEditor
            key={composerVersion}
            compact
            label={isTask ? 'Новая заметка к задаче' : 'Новая связанная заметка'}
            placeholder="Новая заметка…"
            text={text}
            format="plain"
            notes={notes}
            types={types}
            service={service}
            onRefresh={onChange}
            onChange={onTextChange}
            onSubmit={() => void send()}
          />
        </div>
        <button
          type="submit"
          disabled={sending || !text.trim()}
          aria-label="Отправить заметку"
          title="Отправить заметку"
        >
          <TaskIcon kind="send" />
        </button>
      </form>
      {editingNote && (
        <NoteEditDialog
          key={editingNote.id}
          note={editingNote}
          notes={notes}
          types={types}
          service={service}
          onCancel={() => setEditingNote(undefined)}
          onRefresh={onChange}
          onSaved={async () => {
            await onChange();
            setEditingNote(undefined);
          }}
        />
      )}
    </section>
  );
}
