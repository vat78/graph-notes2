import { useEffect, useReducer, useRef, useState } from 'react';
import { TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { TaskList } from './TaskList';
import { TaskDetail } from './TaskDetail';
import { taskFeed } from './task-feed';
import { emptyTaskComposer, taskComposers } from './task-composer';

export function TaskWorkspace({
  notes,
  types,
  references,
  service,
  onChange,
  onShowRecord,
}: {
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onShowRecord: (note: Note) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [composers, dispatch] = useReducer(taskComposers, {});
  const sendingTasks = useRef(new Set<string>());
  const task = notes.find(
    (note) => note.id === selectedId && note.typeId === TYPE_TASK && !note.deletedAt,
  );
  const composer = (task && composers[task.id]) || emptyTaskComposer;
  async function send(taskId: string, text: string) {
    if (sendingTasks.current.has(taskId) || !text.trim()) return false;
    sendingTasks.current.add(taskId);
    dispatch({ type: 'sending', taskId });
    let error = '';
    try {
      await service.createTaskNote(taskId, text);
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
      <div className="task-sidebar">
        <TaskList notes={notes} selectedId={task?.id} onSelect={setSelectedId} />
      </div>
      <div className="task-detail-pane">
        {task ? (
          <TaskDetail
            key={task.id}
            task={task}
            feed={taskFeed(task.id, notes, types, references)}
            notes={notes}
            types={types}
            service={service}
            onChange={onChange}
            onBack={() => setSelectedId(undefined)}
            text={composer.text}
            composerVersion={composer.version}
            sending={composer.sending}
            sendError={composer.error}
            onTextChange={(text) => dispatch({ type: 'edit', taskId: task.id, text })}
            onSend={() => send(task.id, composer.text)}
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
