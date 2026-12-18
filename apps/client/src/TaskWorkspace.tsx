import type { NotePeriod } from './note-time';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { TYPE_CHECK, TYPE_TASK, type LocalNotes } from '@my-notes/shared/local-notes';
import type { Note, NoteReference, NoteType } from '@my-notes/shared/notes';
import { TaskList } from './TaskList';
import { RecordDetail } from './RecordDetail';
import { CreateRecordDialog } from './CreateRecordDialog';
import { recordFeed } from './record-feed';
import { emptyTaskComposer, taskComposers } from './task-composer';
import { readViewPreference, saveViewPreference } from './view-preferences';

const projectTreeKey = 'projectTreeState';

function taskAncestors(task: Note, notes: Note[]): Set<string> {
  const ancestors = new Set<string>();
  let parentId = task.parentId;
  while (parentId && !ancestors.has(parentId)) {
    ancestors.add(parentId);
    parentId = notes.find((note) => note.id === parentId)?.parentId;
  }
  return ancestors;
}

export function TaskWorkspace({
  notes,
  types,
  references,
  service,
  onChange,
  onShowRecord,
  tree = false,
  narrow,
  projectVisit,
  initialSelectedId,
}: {
  notes: Note[];
  types: NoteType[];
  references: NoteReference[];
  service: LocalNotes;
  onChange: () => Promise<void>;
  onShowRecord: (note: Note) => void;
  tree?: boolean;
  narrow: boolean;
  projectVisit: number;
  initialSelectedId?: string;
}) {
  const narrowTree = tree && narrow;
  const [{ selectedId, expanded }, setViewState] = useState(() => {
    const stored = tree ? readViewPreference(projectTreeKey) : {};
    const selectedId =
      initialSelectedId ?? (typeof stored.selectedId === 'string' ? stored.selectedId : undefined);
    const expanded = new Set<string>(
      Array.isArray(stored.expanded)
        ? stored.expanded.filter((id: unknown) => typeof id === 'string')
        : [],
    );
    return { selectedId, expanded };
  });
  const [detailVisit, setDetailVisit] = useState(initialSelectedId ? projectVisit : undefined);
  const [creating, setCreating] = useState<{ parent?: Note }>();
  const [composers, dispatch] = useReducer(taskComposers, {});
  const sendingTasks = useRef(new Set<string>());
  const sidebar = useRef<HTMLDivElement>(null);
  const task = notes.find(
    (note) =>
      note.id === selectedId &&
      (note.typeId === TYPE_TASK || (!tree && note.typeId === TYPE_CHECK)) &&
      !note.deletedAt,
  );
  // A card shown on a wide screen stays open if the window narrows during this visit.
  if (!narrowTree && task && detailVisit !== projectVisit) setDetailVisit(projectVisit);
  const detail = !narrowTree || detailVisit === projectVisit ? task : undefined;
  const composer = (detail && composers[detail.id]) || emptyTaskComposer;
  useEffect(() => {
    if (tree) saveViewPreference(projectTreeKey, { selectedId: task?.id, expanded: [...expanded] });
  }, [tree, task?.id, expanded]);
  const revealSelectedTask = useEffectEvent(() => {
    if (task) revealInTree(task);
  });
  useLayoutEffect(() => {
    if (!narrowTree || detail || !task?.id) return;
    revealSelectedTask();
    const frame = requestAnimationFrame(() =>
      sidebar.current
        ?.querySelector('.project-task[aria-current="true"]')
        ?.scrollIntoView({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [narrowTree, projectVisit, detail, task?.id]);
  function selectTask(id: string) {
    setViewState((current) => ({ ...current, selectedId: id }));
    setDetailVisit(projectVisit);
  }
  function revealInTree(saved: Note) {
    if (!tree) return;
    const ancestors = [...taskAncestors(saved, notes)];
    setViewState((current) => {
      const missing = ancestors.filter((id) => !current.expanded.has(id));
      if (!missing.length) return current;
      return { ...current, expanded: new Set([...current.expanded, ...missing]) };
    });
  }
  const closeDetail = useCallback(() => {
    setDetailVisit(undefined);
    if (!narrowTree) setViewState((current) => ({ ...current, selectedId: undefined }));
  }, [narrowTree]);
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
    if (!detail) return;
    const back = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        event.target instanceof HTMLElement &&
        !event.target.closest('dialog,input,textarea,select,[contenteditable="true"]')
      )
        closeDetail();
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [detail, closeDetail]);
  return (
    <div className="task-layout" data-open={!!detail}>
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
            selectTask(created.id);
            setCreating(undefined);
          }}
        />
      )}
      <div className="task-sidebar" ref={sidebar}>
        <TaskList
          notes={notes}
          selectedId={task?.id}
          onSelect={selectTask}
          tree={tree}
          onCreateTask={() => setCreating({})}
          expanded={expanded}
          onToggle={(id) =>
            setViewState((current) => {
              const next = new Set(current.expanded);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return { ...current, expanded: next };
            })
          }
        />
      </div>
      <div className="task-detail-pane">
        {detail ? (
          <RecordDetail
            key={detail.id}
            record={detail}
            feed={recordFeed(detail.id, notes, types, references)}
            notes={notes}
            types={types}
            references={references}
            service={service}
            onChange={onChange}
            onRecordSaved={revealInTree}
            onBack={closeDetail}
            onCreateSubtask={
              detail.typeId === TYPE_TASK ? () => setCreating({ parent: detail }) : undefined
            }
            period={composer.period}
            onPeriodChange={(period) => dispatch({ type: 'period', taskId: detail.id, period })}
            text={composer.text}
            composerVersion={composer.version}
            sending={composer.sending}
            sendError={composer.error}
            onTextChange={(text) => dispatch({ type: 'edit', taskId: detail.id, text })}
            onSend={(period) => send(detail.id, composer.text, period)}
            onOpenReference={(note) => {
              if (note.typeId === TYPE_TASK || (!tree && note.typeId === TYPE_CHECK)) {
                if (narrowTree) revealInTree(note);
                selectTask(note.id);
              } else onShowRecord(note);
            }}
          />
        ) : (
          <p className="task-detail-placeholder">Выберите задачу</p>
        )}
      </div>
    </div>
  );
}
