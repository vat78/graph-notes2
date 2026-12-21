import { useReducer, useRef } from 'react';
import type { LocalNotes } from '@my-notes/shared/local-notes';
import type { NotePeriod } from './note-time';
import { taskComposers } from './task-composer';

export function useLinkedNoteComposers(
  service: LocalNotes | undefined,
  onChange: () => Promise<void>,
) {
  const [composers, dispatch] = useReducer(taskComposers, {});
  const pending = useRef(new Set<string>());
  async function send(taskId: string, text: string, period: NotePeriod) {
    if (!service || pending.current.has(taskId) || !text.trim()) return false;
    pending.current.add(taskId);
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
      pending.current.delete(taskId);
      dispatch({ type: 'finished', taskId, error });
    }
  }
  return { composers, dispatch, send };
}
