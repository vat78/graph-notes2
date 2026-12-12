import type { NotePeriod } from './note-time';
import { useEffect, useReducer, useRef, useState } from 'react';
import { TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { TaskList } from './TaskList';
import { RecordDetail } from './RecordDetail';
import { CreateRecordDialog } from './CreateRecordDialog';
import { recordFeed } from './record-feed';
import { emptyTaskComposer, taskComposers } from './task-composer';

export function TaskWorkspace({
  notes,
  types,
  references,
  service,
  onChange,
  onShowRecord,
  tree = false,
  initialSelectedId,
}: {
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onShowRecord: (note: Note) => void;
  tree?: boolean;
  initialSelectedId?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);
  const [creating, setCreating] = useState<{ parent?: Note }>();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [composers, dispatch] = useReducer(taskComposers, {});
  const sendingTasks = useRef(new Set<string>());
  const task = notes.find(
    (note) => note.id === selectedId && note.typeId === TYPE_TASK && !note.deletedAt,
  );
  const composer = (task && composers[task.id]) || emptyTaskComposer;
  function revealInTree(saved: Note) {
    const ancestors = new Set<string>();
    let parentId = saved.parentId;
    while (parentId && !ancestors.has(parentId)) {
      ancestors.add(parentId);
      parentId = notes.find((note) => note.id === parentId)?.parentId;
    }
    setExpanded((current) => new Set([...current, ...ancestors]));
  }
  async function send(taskId: string, text: string, period: NotePeriod) {
    if (sendingTasks.current.has(taskId) || !text.trim()) return false;
    sendingTasks.current.add(taskId);
    dispatch({ type: 'sending', taskId });
    let error = '';
    try {
      await service.createLinkedNote(taskId, text, period);
      dispatch({ type: 'saved', taskId, text });
      await onChange();
      return true;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
      return false;
    } finally {
      sendingTasks.current.delete(taskId);
      dispatch({ type: 'finished', taskId, error });
    }
  }
  useEffect(() => {
    if (!task) return;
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
  }, [task]);
  return (
    <div className="task-layout" data-open={!!task}>
      {creating && (
        <CreateRecordDialog
          parent={creating.parent}
          project={tree}
          notes={notes}
          service={service}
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
        <TaskList
          notes={notes}
          selectedId={task?.id}
          onSelect={setSelectedId}
          tree={tree}
          onCreateTask={() => setCreating({})}
          expanded={expanded}
          onToggle={(id) =>
            setExpanded((current) => {
              const next = new Set(current);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
        />
      </div>
      <div className="task-detail-pane">
        {task ? (
          <RecordDetail
            key={task.id}
            record={task}
            feed={recordFeed(task.id, notes, types, references)}
            notes={notes}
            types={types}
            references={references}
            service={service}
            onChange={onChange}
            onRecordSaved={revealInTree}
            onBack={() => setSelectedId(undefined)}
            onCreateSubtask={() => setCreating({ parent: task })}
            period={composer.period}
            onPeriodChange={(period) => dispatch({ type: 'period', taskId: task.id, period })}
            text={composer.text}
            composerVersion={composer.version}
            sending={composer.sending}
            sendError={composer.error}
            onTextChange={(text) => dispatch({ type: 'edit', taskId: task.id, text })}
            onSend={(period) => send(task.id, composer.text, period)}
            onOpenReference={(note) => {
              if (note.typeId === TYPE_TASK) setSelectedId(note.id);
              else onShowRecord(note);
            }}
          />
        ) : (
          <p className="task-detail-placeholder">Выберите задачу</p>
        )}
      </div>
    </div>
  );
}
