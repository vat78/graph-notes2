import { useLayoutEffect, useRef, useState } from 'react';
import { TYPE_NOTE, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { ReferenceEditor } from './ReferenceEditor';
import { NoteTimeFields } from './NoteTimeFields';
import type { NotePeriod } from './note-time';

export function NoteEditDialog({
  note,
  initialPeriod,
  notes,
  types,
  service,
  onDone,
  onRefresh,
  onCancel,
}: {
  note?: Note;
  initialPeriod?: NotePeriod;
  notes: Note[];
  types: NoteType[];
  service: LocalNotes;
  onDone: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [text, setText] = useState(note?.text ?? '');
  const [period, setPeriod] = useState<NotePeriod>(
    () =>
      initialPeriod ?? {
        startedAt: note?.startedAt ?? note!.timestamp,
        timestamp: note!.timestamp,
      },
  );
  const [periodChanged, setPeriodChanged] = useState(!note || !!note.startedAt);
  const [saving, setSaving] = useState(false);
  const [committed, setCommitted] = useState<'saved' | 'deleted'>();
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
  async function commit(action: 'saved' | 'deleted', write: () => Promise<unknown>) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (!committed) {
        await write();
        setCommitted(action);
      }
      await onDone();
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
  function save() {
    return commit('saved', () =>
      service.saveNote(
        {
          ...(note ?? { typeId: TYPE_NOTE, textFormat: 'plain' }),
          text,
          ...(periodChanged ? period : {}),
        },
        note?.id,
        note,
      ),
    );
  }
  return (
    <>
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
            <h2 id="note-edit-title">{note ? 'Редактирование заметки' : 'Новая заметка'}</h2>
          </header>
          <div className="note-edit-body">
            {!note?.startedAt && note && (
              <p className="hint">
                У этой заметки начало не задано. Измените время, чтобы задать интервал.
              </p>
            )}
            <NoteTimeFields
              value={period}
              onChange={(value) => {
                setPeriod(value);
                setPeriodChanged(true);
              }}
              disabled={saving || !!committed}
            />
            <ReferenceEditor
              text={text}
              format={note?.textFormat ?? 'plain'}
              notes={notes}
              types={types}
              service={service}
              onRefresh={onRefresh}
              onChange={setText}
              compact
              label="Текст заметки"
              disabled={saving || !!committed}
              portalContainer={portalContainer}
              onSubmit={() => void save()}
            />
            {error && (
              <p className="task-detail-error" role="alert">
                {committed === 'deleted'
                  ? `Заметка удалена. Не удалось обновить ленту: ${error}`
                  : committed === 'saved'
                    ? `Заметка сохранена. Не удалось обновить ленту: ${error}`
                    : error}
              </p>
            )}
          </div>
          <footer>
            {note && !committed && (
              <button
                type="button"
                className="secondary note-delete-action"
                disabled={saving}
                onClick={() => deleteDialog.current?.showModal()}
              >
                Удалить заметку
              </button>
            )}
            <button type="button" className="secondary" disabled={saving} onClick={onCancel}>
              Отмена
            </button>
            <button type="submit" disabled={saving}>
              {committed ? 'Обновить ленту' : 'Сохранить заметку'}
            </button>
          </footer>
        </form>
      </dialog>
      {note && (
        <dialog
          className="note-edit-dialog"
          ref={deleteDialog}
          aria-labelledby="note-delete-title"
          aria-describedby="note-delete-warning"
        >
          <header>
            <h2 id="note-delete-title">Удалить заметку?</h2>
          </header>
          <div className="note-edit-body">
            <p id="note-delete-warning">Отменить удаление нельзя.</p>
          </div>
          <footer>
            <button
              type="button"
              className="secondary"
              onClick={() => deleteDialog.current?.close()}
            >
              Отмена
            </button>
            <button
              type="button"
              className="note-delete-confirm"
              disabled={saving || !!committed}
              onClick={() => {
                deleteDialog.current?.close();
                void commit('deleted', () => service.deleteNote(note.id));
              }}
            >
              Удалить
            </button>
          </footer>
        </dialog>
      )}
    </>
  );
}
