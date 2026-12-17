import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { Note } from '@my-notes/shared/notes';
import { excludedParentIds, parentPath } from './parent-options';

export function MergeRecordDialog({
  record: initialRecord,
  notes,
  service,
  onMerged,
  onCancel,
}: {
  record: Note;
  notes: Note[];
  service: LocalNotes;
  onMerged: (target: Note) => Promise<void>;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const prefix = useId();
  const [record] = useState(initialRecord);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [target, setTarget] = useState<Note>();
  const [saving, setSaving] = useState(false);
  const [merged, setMerged] = useState<Note>();
  const [error, setError] = useState('');
  const excluded = excludedParentIds(notes, record.id);
  const candidates = notes
    .filter(
      (note) =>
        !note.deletedAt &&
        note.typeId === record.typeId &&
        !excluded.has(note.id) &&
        (note.title ?? note.text)
          .toLocaleLowerCase('ru')
          .includes(query.trim().toLocaleLowerCase('ru')),
    )
    .sort((a, b) => (a.title ?? a.text).localeCompare(b.title ?? b.text, 'ru'))
    .slice(0, 20);
  const selected = Math.min(active, Math.max(0, candidates.length - 1));
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useLayoutEffect(() => {
    if (target) cancel.current?.focus();
    else input.current?.focus();
  }, [target]);
  useLayoutEffect(() => {
    dialog.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, query]);
  async function merge() {
    if (!target || saving) return;
    setSaving(true);
    setError('');
    try {
      const saved = merged ?? (await service.mergeNotes(record.id, target.id, record, target));
      setMerged(saved);
      await onMerged(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="note-edit-dialog merge-record-dialog"
      aria-labelledby={`${prefix}-title`}
      aria-describedby={target ? `${prefix}-warning` : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
    >
      <header>
        <h2 id={`${prefix}-title`}>{target ? 'Подтвердите объединение' : 'Объединить записи'}</h2>
      </header>
      <div className="note-edit-body">
        {target ? (
          <>
            <p id={`${prefix}-warning`}>
              Хотите ли вы заменить запись «{record.title ?? record.text}» на «
              {target.title ?? target.text}»?
            </p>
            <p>
              Все ссылки будут перенаправлены на выбранную запись. Текущая запись будет удалена.
              Текст и поля текущей записи не переносятся. Отменить объединение нельзя.
            </p>
          </>
        ) : (
          <>
            <label htmlFor={`${prefix}-query`}>Заменить на запись</label>
            <input
              ref={input}
              id={`${prefix}-query`}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={true}
              aria-controls={`${prefix}-options`}
              aria-activedescendant={candidates.length ? `${prefix}-option-${selected}` : undefined}
              autoComplete="off"
              placeholder="Поиск по названию…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  if (candidates.length)
                    setActive(
                      (selected + (event.key === 'ArrowDown' ? 1 : candidates.length - 1)) %
                        candidates.length,
                    );
                } else if (
                  event.key === 'Enter' &&
                  candidates[selected] &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  setTarget(candidates[selected]);
                }
              }}
            />
            <select
              id={`${prefix}-options`}
              className="merge-record-options"
              aria-label="Записи для замены"
              size={Math.max(2, Math.min(6, candidates.length))}
              value={candidates[selected]?.id ?? ''}
              onChange={(event) =>
                setActive(candidates.findIndex((note) => note.id === event.target.value))
              }
              onClick={(event) => {
                const option = event.target;
                if (option instanceof HTMLOptionElement)
                  setTarget(candidates.find((note) => note.id === option.value));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && candidates[selected]) {
                  event.preventDefault();
                  setTarget(candidates[selected]);
                }
              }}
            >
              {candidates.map((note, index) => (
                <option
                  key={note.id}
                  value={note.id}
                  id={`${prefix}-option-${index}`}
                  data-active={selected === index}
                  title={parentPath(notes, note)}
                >
                  {note.title ?? note.text}
                </option>
              ))}
            </select>
            {!candidates.length && <output>Подходящих записей нет</output>}
            <p className="hint">
              Можно выбрать запись того же типа. Текущая запись и её потомки исключены.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="task-detail-error">
            {merged ? `Записи объединены. Не удалось обновить данные: ${error}` : error}
          </p>
        )}
      </div>
      <footer>
        <button
          ref={cancel}
          type="button"
          className="secondary"
          disabled={saving}
          onClick={onCancel}
        >
          Отмена
        </button>
        {!target && (
          <button
            type="button"
            disabled={!candidates.length}
            onClick={() => setTarget(candidates[selected])}
          >
            Выбрать
          </button>
        )}
        {target && !merged && (
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => {
              setTarget(undefined);
              setError('');
            }}
          >
            Назад
          </button>
        )}
        {target && (
          <button type="button" disabled={saving} onClick={() => void merge()}>
            {merged ? 'Обновить данные' : saving ? 'Объединение…' : 'Объединить'}
          </button>
        )}
      </footer>
    </dialog>
  );
}
