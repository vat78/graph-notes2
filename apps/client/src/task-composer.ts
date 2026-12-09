import type { NotePeriod } from './note-time';
type Composer = {
  period?: NotePeriod;
  text: string;
  version: number;
  sending: boolean;
  error: string;
};

export const emptyTaskComposer: Composer = { text: '', version: 0, sending: false, error: '' };

export function taskComposers(
  state: Record<string, Composer>,
  action:
    | { type: 'edit'; taskId: string; text: string }
    | { type: 'period'; taskId: string; period: NotePeriod }
    | { type: 'sending'; taskId: string }
    | { type: 'saved'; taskId: string; text: string }
    | { type: 'finished'; taskId: string; error: string },
): Record<string, Composer> {
  const current = state[action.taskId] ?? emptyTaskComposer;
  let next: Composer;
  switch (action.type) {
    case 'edit':
      next = { ...current, text: action.text };
      break;
    case 'period':
      next = { ...current, period: action.period };
      break;
    case 'sending':
      next = { ...current, sending: true, error: '' };
      break;
    case 'saved':
      if (current.text !== action.text) return state;
      next = { ...current, period: undefined, text: '', version: current.version + 1 };
      break;
    case 'finished':
      next = { ...current, sending: false, error: action.error };
      break;
  }
  return { ...state, [action.taskId]: next };
}
