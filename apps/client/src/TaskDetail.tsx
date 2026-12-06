import { useLayoutEffect, useRef, useState } from 'react';
import {
  TYPE_USER,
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
import { NoteEditDialog } from './NoteEditDialog';

function messageInk(color: string) {
  const rgb = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255);
  const [r, g, b] = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.4 ? '#172e35' : light > 0.179 ? '#000000' : '#ffffff';
}

export function TaskDetail({
  task,
  feed,
  notes,
  types,
  service,
  onChange,
  onBack,
  onOpenReference,
  text,
  onTextChange,
}: {
  task: Note;
  feed: Note[];
  notes: Note[];
  types: NoteType[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onBack: () => void;
  onOpenReference: (note: Note) => void;
  text: string;
  onTextChange: (text: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editingNote, setEditingNote] = useState<Note>();
  const [editBase, setEditBase] = useState(task);
  const [title, setTitle] = useState(task.title ?? '');
  const [due, setDue] = useState(taskDueDate(task) ?? '');
  const [closed, setClosed] = useState(task.fieldValues['field-closed'] === true);
  const composer = useRef<HTMLDivElement>(null);
  const latestText = useRef(text);
  const [composerVersion, setComposerVersion] = useState(0);
  useLayoutEffect(() => {
    latestText.current = text;
  }, [text]);
  const messages = useRef<HTMLDivElement>(null);
  const followEnd = useRef(true);
  const lastMessageId = feed.at(-1)?.id;
  useLayoutEffect(() => {
    if (followEnd.current && messages.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [lastMessageId]);
  useLayoutEffect(() => {
    const node = messages.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (followEnd.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const completed = task.fieldValues['field-closed'] === true;
  const author = notes.find(
    (note) => note.id === task.authorId && note.typeId === TYPE_USER && !note.deletedAt,
  );
  async function updateTask(values: { title: string; due: string; closed: boolean }) {
    setSaving(true);
    setError('');
    try {
      const current = editing ? editBase : task;
      const fieldValues: Note['fieldValues'] = {
        ...current.fieldValues,
        'field-closed': values.closed,
      };
      if (values.due) fieldValues['field-due-date'] = values.due;
      else delete fieldValues['field-due-date'];
      const input: NoteInput = {
        typeId: current.typeId,
        title: values.title,
        text: current.text,
        textFormat: current.textFormat,
        timestamp: current.timestamp,
        parentId: current.parentId,
        fieldValues,
      };
      await service.saveNote(input, current.id, current);
      await onChange();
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
    setSending(true);
    setError('');
    const sentText = text;
    try {
      await service.createTaskNote(task.id, sentText);
      if (latestText.current === sentText) {
        onTextChange('');
        setComposerVersion((version) => version + 1);
      }
      followEnd.current = true;
      await onChange();
      requestAnimationFrame(() =>
        composer.current
          ?.querySelector<HTMLElement>('[contenteditable="true"]')
          ?.focus({ preventScroll: true }),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSending(false);
    }
  }
  return (
    <section className="task-conversation" aria-label={`Задача: ${task.title}`}>
      <header className="task-detail-header" id={`note-${task.id}`}>
        <button
          className="task-icon-button task-back"
          type="button"
          onClick={onBack}
          aria-label="К списку задач"
          title="К списку задач"
        >
          <TaskIcon kind="back" />
        </button>
        <div className="task-detail-heading">
          <div className="task-detail-title">
            <button
              type="button"
              className="task-icon-button task-status"
              disabled={saving || sending || editing}
              aria-label="Задача завершена"
              aria-pressed={completed}
              title={completed ? 'Возобновить задачу' : 'Завершить задачу'}
              onClick={() =>
                void updateTask({
                  title: task.title ?? '',
                  due: taskDueDate(task) ?? '',
                  closed: !completed,
                })
              }
            >
              <TaskIcon kind={completed ? 'done' : 'circle'} />
            </button>
            <h2>{task.title}</h2>
          </div>
          <div className="task-detail-meta">
            <span>Автор: {author?.title ?? 'Недоступный автор'}</span>
            <span>
              Срок:{' '}
              {taskDueDate(task) ? (
                <time dateTime={taskDueDate(task)}>
                  {taskDueDate(task)!.split('-').reverse().join('.')}
                </time>
              ) : (
                'Без даты'
              )}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="task-icon-button"
          aria-label="Редактировать задачу"
          title="Редактировать задачу"
          disabled={saving || sending}
          onClick={() => {
            setTitle(task.title ?? '');
            setEditBase(task);
            setDue(taskDueDate(task) ?? '');
            setClosed(completed);
            setError('');
            setEditing(true);
          }}
        >
          <TaskIcon kind="edit" />
        </button>
      </header>
      {editing && (
        <form
          className="task-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void updateTask({ title, due, closed });
          }}
        >
          <fieldset disabled={saving || sending}>
            <legend>Редактирование задачи</legend>
            <label>
              Название задачи
              <input
                aria-label="Название задачи"
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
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
            <div className="task-edit-actions">
              <button type="submit">Сохранить задачу</button>
              <button type="button" className="secondary" onClick={() => setEditing(false)}>
                Отмена
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="task-detail-error" role="alert">
          {error}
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
        {feed.length ? (
          <ol aria-label="Связанные заметки">
            {feed.map((note) => {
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
                      {new Date(note.timestamp).toLocaleString('ru-RU', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="task-feed-empty">Заметок пока нет</p>
        )}
      </div>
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
            label="Новая заметка к задаче"
            placeholder="Новая заметка…"
            text={text}
            format="plain"
            notes={notes}
            types={types}
            onChange={(value) => {
              latestText.current = value;
              onTextChange(value);
            }}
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
