import type { NotePeriod } from './note-time';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { directories, type DirectoryView } from './directories';
import { DirectoryList } from './DirectoryList';
import { RecordDetail } from './RecordDetail';
import { CreateRecordDialog } from './CreateRecordDialog';
import { ReferenceEditor } from './ReferenceEditor';
import { recordFeed } from './record-feed';
import { emptyTaskComposer, taskComposers } from './task-composer';

export function DirectoryWorkspace({
  view,
  notes,
  types,
  references,
  service,
  initialSelectedId,
  onChange,
  onShowRecord,
}: {
  view: DirectoryView;
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  initialSelectedId?: string;
  onChange: () => Promise<void>;
  onShowRecord: (note: Note) => void;
}) {
  const config = directories[view];
  const createTextLabel = 'createTextLabel' in config ? config.createTextLabel : undefined;
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [creating, setCreating] = useState<{ parent?: Note }>();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [composers, dispatch] = useReducer(taskComposers, {});
  const pending = useRef(new Set<string>());
  const record = notes.find(
    (note) =>
      note.id === selectedId &&
      !note.deletedAt &&
      types.some((type) => type.id === note.typeId && !type.deletedAt) &&
      config.typeIds.some((id) => id === note.typeId),
  );
  const composer = (record && composers[record.id]) || emptyTaskComposer;
  function revealInTree(saved: Note) {
    const ancestors = new Set<string>();
    let id = saved.parentId;
    while (id && !ancestors.has(id)) {
      ancestors.add(id);
      id = notes.find((note) => note.id === id)?.parentId;
    }
    setExpanded((current) => new Set([...current, ...ancestors]));
  }
  async function send(id: string, text: string, period: NotePeriod) {
    if (pending.current.has(id) || !text.trim()) return false;
    pending.current.add(id);
    dispatch({ type: 'sending', taskId: id });
    let error = '';
    try {
      await service.createLinkedNote(id, text, period);
      dispatch({ type: 'saved', taskId: id, text });
      await onChange();
      return true;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
      return false;
    } finally {
      pending.current.delete(id);
      dispatch({ type: 'finished', taskId: id, error });
    }
  }
  useEffect(() => {
    if (!record) return;
    const back = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        event.target instanceof HTMLElement &&
        !event.target.closest('dialog,input,textarea,select,[contenteditable="true"]')
      )
        setSelectedId(undefined);
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [record]);
  const createType = types.find(
    (type) => type.id === (creating?.parent?.typeId ?? config.typeIds[0]) && !type.deletedAt,
  );
  return (
    <div className="task-layout" data-open={!!record}>
      {creating && createType && (
        <CreateRecordDialog
          parent={creating.parent}
          recordType={createType}
          heading={config.createTitle}
          notes={notes}
          service={service}
          renderText={
            createTextLabel
              ? (props) => (
                  <div className="reference-editor-field">
                    <span>{createTextLabel}</span>
                    <ReferenceEditor
                      {...props}
                      compact
                      label={createTextLabel}
                      format="plain"
                      notes={notes}
                      types={types}
                      service={service}
                      onRefresh={onChange}
                    />
                  </div>
                )
              : undefined
          }
          onCancel={() => setCreating(undefined)}
          onSaved={async (created) => {
            await onChange();
            revealInTree(created);
            setSelectedId(created.id);
            setCreating(undefined);
          }}
        />
      )}
      <div className="task-sidebar">
        <DirectoryList
          view={view}
          notes={notes}
          types={types}
          selectedId={record?.id}
          onSelect={setSelectedId}
          expanded={expanded}
          onToggle={(id) =>
            setExpanded((current) => {
              const next = new Set(current);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onCreate={() => setCreating({})}
        />
      </div>
      <div className="task-detail-pane">
        {record ? (
          <RecordDetail
            key={record.id}
            record={record}
            feed={recordFeed(record.id, notes, types, references)}
            notes={notes}
            types={types}
            references={references}
            service={service}
            onChange={onChange}
            onRecordSaved={revealInTree}
            onBack={() => setSelectedId(undefined)}
            backLabel={config.backLabel}
            childLabel={config.childLabel}
            onCreateSubtask={
              config.hierarchical ? () => setCreating({ parent: record }) : undefined
            }
            period={composer.period}
            onPeriodChange={(period) => dispatch({ type: 'period', taskId: record.id, period })}
            text={composer.text}
            composerVersion={composer.version}
            sending={composer.sending}
            sendError={composer.error}
            onTextChange={(text) => dispatch({ type: 'edit', taskId: record.id, text })}
            onSend={(period) => send(record.id, composer.text, period)}
            onOpenReference={(note) => {
              if (config.typeIds.some((id) => id === note.typeId)) setSelectedId(note.id);
              else onShowRecord(note);
            }}
          />
        ) : (
          <p className="task-detail-placeholder">{config.placeholder}</p>
        )}
      </div>
    </div>
  );
}
