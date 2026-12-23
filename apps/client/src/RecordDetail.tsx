import { useCurrentTime } from './use-current-time';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  TYPE_USER,
  defaultNoteStart,
  TYPE_TASK,
  TYPE_TECHNICAL,
  TYPE_NOTE,
  TYPE_PAGE,
  TYPE_CHECK,
  type LocalNotes,
  type NoteInput,
} from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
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
import { recordRelations } from './record-relations';
import { MergeRecordDialog } from './MergeRecordDialog';
import { RecordLinks } from './RecordLinks';
import { CheckFields, checkDraft } from './CheckFields';
import { CheckActions, CheckResults } from './CheckResults';
import { parseReferences } from '@my-notes/shared/references';
import { lastTaskColor, projectColors } from './project-colors';
import { ProjectColorField } from './ProjectColorField';

export function RecordDetail({
  record,
  feed,
  notes,
  types,
  references,
  service,
  onChange,
  onRecordSaved,
  onBack,
  onCreateSubtask,
  backLabel = 'К списку задач',
  childLabel = 'Добавить подзадачу',
  portalContainer,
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
  references: NoteReference[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onRecordSaved?: (saved: Note) => void;
  onBack: () => void;
  onCreateSubtask?: () => void;
  backLabel?: string;
  childLabel?: string;
  portalContainer?: HTMLElement | null;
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
  const isPage = record.typeId === TYPE_PAGE;
  const isCheck = record.typeId === TYPE_CHECK;
  const isNote = record.typeId === TYPE_NOTE;
  const recordType = types.find((type) => type.id === record.typeId);
  const isHierarchical = recordType?.hierarchical ?? false;
  const hasHistory = recordType?.referenceable ?? false;
  const hasTextTab = isPage || !hasHistory;
  const defaultTab = hasTextTab ? 'text' : isCheck ? 'results' : 'history';
  const recordHeading = record.title ?? (isNote ? 'Заметка' : (recordType?.name ?? 'Запись'));
  const recordLabel = isPage ? 'страницу' : isTask ? 'задачу' : isNote ? 'заметку' : 'запись';
  const editLabel = `Редактировать ${recordLabel}`;
  const deleteLabel = `Удалить ${recordLabel}`;
  const descriptionLabel = isPage
    ? 'Текст страницы'
    : isTask
      ? 'Описание задачи'
      : isNote
        ? 'Текст заметки'
        : hasTextTab
          ? 'Текст записи'
          : 'Описание записи';
  const titleLabel = isTask ? 'Название задачи' : 'Название';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [confirmingDeletion, setConfirmingDeletion] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = deleteDialog.current;
    if (confirmingDeletion) dialog?.showModal();
    else dialog?.close();
  }, [confirmingDeletion]);
  const [editingNote, setEditingNote] = useState<Note>();
  const [showTechnical, setShowTechnical] = useState(false);
  const [selectedTab, setSelectedTab] = useState(defaultTab);
  const prefix = useId();
  const overview = useRef<HTMLElement>(null);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [overviewOverflow, setOverviewOverflow] = useState({ heading: false, description: false });
  useLayoutEffect(() => {
    if (overviewExpanded || !overview.current) return;
    const heading = overview.current.querySelectorAll<HTMLElement>(
      '.task-detail-title h2, .task-detail-meta > span',
    );
    const description = overview.current.querySelector<HTMLElement>('.task-description .note-text');
    function measure() {
      setOverviewOverflow({
        heading: Array.from(heading).some(
          (element) =>
            element.scrollHeight > element.clientHeight ||
            element.scrollWidth > element.clientWidth,
        ),
        description: !!description && description.scrollHeight > description.clientHeight,
      });
    }
    measure();
    const observer = new ResizeObserver(measure);
    heading.forEach((element) => observer.observe(element));
    if (description) observer.observe(description);
    return () => observer.disconnect();
  }, [overviewExpanded, record.title, record.text, record.textFormat, editing, notes, types]);
  const showOverviewToggle =
    overviewExpanded || overviewOverflow.heading || overviewOverflow.description;
  const relations = recordRelations(record, feed, notes, types, references);
  const tabs = [
    ...(hasTextTab
      ? [{ id: 'text', label: descriptionLabel, icon: <TaskIcon kind="records" /> }]
      : []),
    ...(isCheck
      ? [{ id: 'results', label: 'Результаты проверки', icon: <TaskIcon kind="check" /> }]
      : []),
    ...(hasHistory ? [{ id: 'history', label: 'История', icon: <TaskIcon kind="history" /> }] : []),
    ...(isHierarchical
      ? [{ id: 'children', label: 'Дочерние объекты', icon: <TaskIcon kind="hierarchy" /> }]
      : []),
    ...relations.types.map(({ type, label }) => ({
      id: type.id,
      label,
      icon:
        type.id === TYPE_PAGE ? (
          <TaskIcon kind="page" />
        ) : type.id === TYPE_TASK ? (
          <TaskIcon kind="task" />
        ) : type.id === TYPE_CHECK ? (
          <TaskIcon kind="check" />
        ) : (
          <span aria-hidden="true">{type.icon || '📄'}</span>
        ),
    })),
  ];
  const activeTab = tabs.some((tab) => tab.id === selectedTab) ? selectedTab : defaultTab;
  const related = relations.types.find(({ type }) => type.id === activeTab);
  const visibleFeed = showTechnical ? feed : feed.filter((note) => note.typeId !== TYPE_TECHNICAL);
  const [editBase, setEditBase] = useState(record);
  const [title, setTitle] = useState(record.title ?? '');
  const [description, setDescription] = useState(record.text);
  const [due, setDue] = useState(taskDueDate(record) ?? '');
  const [schedule, setSchedule] = useState(() => checkDraft(record));
  const [closed, setClosed] = useState(record.fieldValues['field-closed'] === true);
  const [parentId, setParentId] = useState<string | null>(record.parentId ?? null);
  const [taskColor, setTaskColor] = useState(record.taskColor);
  const colors = useMemo(() => projectColors(notes), [notes]);
  const composer = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const followEnd = useRef(true);
  const lastMessageId = visibleFeed.at(-1)?.id;
  useLayoutEffect(() => {
    if (followEnd.current && messages.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [lastMessageId, showTechnical, activeTab]);
  useLayoutEffect(() => {
    const node = messages.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (followEnd.current && node.clientHeight) node.scrollTop = node.scrollHeight;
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
    taskColor?: string | null;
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
        ...(hasHistory ? { title: values.title } : {}),
        text: values.description,
        textFormat: current.textFormat,
        timestamp: current.timestamp,
        ...(isCheck ? schedule : {}),
        ...(isHierarchical ? { parentId: values.parentId } : {}),
        ...(isTask ? { taskColor: values.taskColor } : {}),
        fieldValues,
      };
      const saved = await service.saveNote(input, current.id, current);
      await onChange();
      onRecordSaved?.(saved);
      if (hasTextTab) setSelectedTab('text');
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
  async function requestDeletion() {
    if (saving || sending || editing) return;
    setSaving(true);
    setError('');
    try {
      await service.checkNoteDeletion(record.id);
      setConfirmingDeletion(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }
  async function deleteRecord() {
    if (saving) return;
    setSaving(true);
    setError('');
    let deleted = false;
    try {
      await service.deleteNote(record.id);
      deleted = true;
      await onChange();
      onBack();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(deleted ? `Запись удалена. Не удалось обновить список: ${message}` : message);
    } finally {
      setConfirmingDeletion(false);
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
  function renderRecords(items: Note[], label: string) {
    return <RecordLinks items={items} label={label} types={types} onOpen={onOpenReference} />;
  }
  return (
    <section
      className="task-conversation"
      aria-label={
        record.title
          ? `${isPage ? 'Страница' : isTask ? 'Задача' : 'Запись'}: ${recordHeading}`
          : recordHeading
      }
    >
      {merging && (
        <MergeRecordDialog
          record={record}
          notes={notes}
          service={service}
          onCancel={() => setMerging(false)}
          onMerged={async (target) => {
            await onChange();
            setMerging(false);
            onOpenReference(target);
          }}
        />
      )}
      <dialog
        className="note-edit-dialog"
        ref={deleteDialog}
        aria-labelledby={`${prefix}-delete-title`}
        aria-describedby={`${prefix}-delete-warning`}
        onClose={() => setConfirmingDeletion(false)}
        onCancel={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <header>
          <h2 id={`${prefix}-delete-title`}>{deleteLabel}?</h2>
        </header>
        <div className="note-edit-body">
          <p id={`${prefix}-delete-warning`}>
            {record.title ? `Запись «${record.title}»` : isNote ? 'Заметка' : 'Запись'} будет
            удалена. Отменить удаление нельзя.
          </p>
        </div>
        <footer>
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => setConfirmingDeletion(false)}
          >
            Отмена
          </button>
          <button type="button" disabled={saving} onClick={() => void deleteRecord()}>
            Удалить
          </button>
        </footer>
      </dialog>
      <section
        className="task-overview"
        id={`${prefix}-overview`}
        ref={overview}
        data-expanded={overviewExpanded}
        aria-label="Сведения о записи"
      >
        <header
          className="task-detail-header"
          id={portalContainer ? undefined : `note-${record.id}`}
        >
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
              <h2>{recordHeading}</h2>
            </div>
            <div className="task-detail-meta">
              {parent && (
                <span>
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
              {!isPage && <span>Автор: {author?.title ?? 'Недоступный автор'}</span>}
              {!hasHistory && (
                <span>
                  <time dateTime={record.timestamp}>{noteTimeLabel(record)}</time>
                </span>
              )}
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
          <div className="task-header-actions">
            <button
              type="button"
              className="task-icon-button"
              aria-label={deleteLabel}
              title={deleteLabel}
              disabled={saving || sending || editing}
              onClick={() => void requestDeletion()}
            >
              <TaskIcon kind="delete" />
            </button>
            {![TYPE_NOTE, TYPE_TECHNICAL, TYPE_CHECK].includes(record.typeId) && (
              <button
                type="button"
                className="task-icon-button"
                aria-label="Объединить"
                title={
                  record.id === DEMO_USER
                    ? 'Тестовый пользователь нужен для работы прототипа'
                    : 'Объединить'
                }
                disabled={saving || sending || editing || record.id === DEMO_USER}
                onClick={() => setMerging(true)}
              >
                <TaskIcon kind="merge" />
              </button>
            )}
            <button
              type="button"
              className="task-icon-button"
              aria-label={editLabel}
              title={editLabel}
              disabled={saving || sending}
              onClick={() => {
                if (!hasHistory && record.typeId !== TYPE_TECHNICAL) {
                  setEditingNote(record);
                  return;
                }
                setTitle(record.title ?? '');
                setDescription(record.text);
                setEditBase(record);
                setDue(taskDueDate(record) ?? '');
                setSchedule(checkDraft(record));
                setClosed(completed);
                setParentId(record.parentId ?? null);
                setTaskColor(record.taskColor);
                setError('');
                setOverviewExpanded(false);
                setEditing(true);
              }}
            >
              <TaskIcon kind="edit" />
            </button>
          </div>
        </header>
        {!hasTextTab && !editing && record.text && (
          <section
            className="task-description"
            aria-label={descriptionLabel}
            inert={!overviewExpanded && overviewOverflow.description}
          >
            <ReferenceText
              text={record.text}
              format={record.textFormat}
              notes={notes}
              types={types}
              onNavigate={onOpenReference}
            />
          </section>
        )}
      </section>
      {isCheck && !editing && (
        <CheckActions record={record} service={service} onChange={onChange} disabled={saving} />
      )}
      {(!hasTextTab || activeTab === 'history' || showOverviewToggle || onCreateSubtask) && (
        <div className="task-detail-actions">
          {showOverviewToggle && (
            <button
              type="button"
              className="secondary task-overview-toggle"
              aria-expanded={overviewExpanded}
              aria-controls={`${prefix}-overview`}
              onClick={() => setOverviewExpanded(!overviewExpanded)}
            >
              {overviewExpanded ? 'Свернуть' : 'Подробнее'}
              <TaskIcon kind="down" />
            </button>
          )}
          {onCreateSubtask && (
            <button type="button" className="secondary" onClick={onCreateSubtask} disabled={saving}>
              <TaskIcon kind="add" />
              {childLabel}
            </button>
          )}
          {activeTab === 'history' && (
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
          )}
        </div>
      )}
      {editing && (
        <form
          className="task-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void updateRecord({
              title,
              description,
              due,
              closed,
              parentId,
              taskColor: taskColor ?? null,
            });
          }}
        >
          <fieldset disabled={saving || sending}>
            <legend>
              {isPage
                ? 'Редактирование страницы'
                : isTask
                  ? 'Редактирование задачи'
                  : 'Редактирование записи'}
            </legend>
            {hasHistory && (
              <label>
                {titleLabel}
                <input
                  aria-label={titleLabel}
                  required
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
            )}
            {isHierarchical && (
              <ParentSelect
                notes={notes}
                typeId={record.typeId}
                value={parentId}
                excludeId={record.id}
                onChange={setParentId}
                disabled={saving || sending}
                label={isTask ? 'Родительская задача' : 'Родитель'}
                portalContainer={portalContainer}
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
                portalContainer={portalContainer}
              />
            </div>
            {isTask && (
              <>
                <ProjectColorField
                  value={taskColor}
                  inheritedColor={parentId ? colors.get(parentId) : undefined}
                  onChange={setTaskColor}
                />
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
            {isCheck && <CheckFields value={schedule} onChange={setSchedule} />}
            <div className="task-edit-actions">
              <button type="submit">
                {isPage ? 'Сохранить страницу' : isTask ? 'Сохранить задачу' : 'Сохранить запись'}
              </button>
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
      <div className="record-tabs" role="tablist" aria-label="Разделы карточки">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`${prefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-label={tab.label}
            title={tab.label}
            aria-selected={activeTab === tab.id}
            data-relation={index >= tabs.length - relations.types.length}
            aria-controls={`${prefix}-panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setSelectedTab(tab.id)}
            onKeyDown={(event) => {
              const next =
                event.key === 'ArrowRight'
                  ? (index + 1) % tabs.length
                  : event.key === 'ArrowLeft'
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? tabs.length - 1
                        : undefined;
              if (next === undefined) return;
              event.preventDefault();
              setSelectedTab(tabs[next].id);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                [next]?.focus();
            }}
          >
            {tab.icon}
            <span className="tab-name">{tab.label}</span>
            {tab.id === 'history' && <span className="tab-count">{visibleFeed.length}</span>}
          </button>
        ))}
      </div>
      {hasTextTab && (
        <div
          className="record-panel record-relations"
          role="tabpanel"
          id={`${prefix}-panel-text`}
          aria-labelledby={`${prefix}-tab-text`}
          hidden={activeTab !== 'text'}
          tabIndex={0}
        >
          {!editing && (
            <ReferenceText
              text={record.text || (hasHistory ? '' : 'Пустой текст')}
              format={record.textFormat}
              notes={notes}
              types={types}
              onNavigate={onOpenReference}
            />
          )}
        </div>
      )}
      {hasHistory && (
        <div
          className="record-panel record-history"
          role="tabpanel"
          id={`${prefix}-panel-history`}
          aria-labelledby={`${prefix}-tab-history`}
          hidden={activeTab !== 'history'}
          tabIndex={0}
        >
          <div
            className="task-messages"
            ref={messages}
            onScroll={() => {
              const node = messages.current;
              if (node)
                followEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
            }}
          >
            {visibleFeed.length ? (
              <ol aria-label="Связанные заметки">
                {visibleFeed.map((note) => {
                  const type = types.find((type) => type.id === note.typeId)!;
                  const parts = parseReferences(note.text, note.textFormat);
                  const color =
                    (note.typeId === TYPE_TECHNICAL ? undefined : lastTaskColor(parts, colors)) ??
                    type.color;
                  return (
                    <li
                      key={note.id}
                      id={portalContainer ? undefined : `message-${note.id}`}
                      className={
                        note.authorId === DEMO_USER
                          ? 'task-message task-message-own'
                          : 'task-message'
                      }
                      style={{ borderLeftColor: color }}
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
                          parts={parts}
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
                portalContainer={portalContainer}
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
        </div>
      )}
      {tabs
        .filter((tab) => tab.id !== 'history' && tab.id !== 'text')
        .map((tab) => (
          <div
            key={tab.id}
            className="record-panel record-relations"
            role="tabpanel"
            id={`${prefix}-panel-${tab.id}`}
            aria-labelledby={`${prefix}-tab-${tab.id}`}
            hidden={activeTab !== tab.id}
            tabIndex={0}
          >
            {activeTab === tab.id &&
              (tab.id === 'children' ? (
                renderRecords(relations.children, 'Прямые потомки')
              ) : tab.id === 'results' ? (
                <CheckResults checks={[record]} />
              ) : tab.id === TYPE_CHECK && related ? (
                <CheckResults
                  checks={[...related.direct, ...related.incoming, ...related.indirect]}
                  onOpen={onOpenReference}
                />
              ) : (
                related && (
                  <>
                    <h3>В описании</h3>
                    {renderRecords(related.direct, 'Объекты из описания')}
                    <h3>Ссылаются на этот объект</h3>
                    {renderRecords(related.incoming, 'Объекты с обратными ссылками')}
                    <h3>В заметках</h3>
                    {renderRecords(related.indirect, 'Объекты из заметок')}
                  </>
                )
              ))}
          </div>
        ))}
      {editingNote && (
        <NoteEditDialog
          key={editingNote.id}
          note={editingNote}
          notes={notes}
          types={types}
          service={service}
          onCancel={() => setEditingNote(undefined)}
          onRefresh={onChange}
          onDone={async () => {
            await onChange();
            setEditingNote(undefined);
          }}
        />
      )}
    </section>
  );
}
