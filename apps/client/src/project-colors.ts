import { TYPE_TASK, type Note } from '@my-notes/shared/notes';
import type { TextPart } from '@my-notes/shared/references';

export function projectColors(notes: Note[]): Map<string, string | undefined> {
  const tasks = new Map(
    notes
      .filter((note) => note.typeId === TYPE_TASK && !note.deletedAt)
      .map((note) => [note.id, note]),
  );
  const colors = new Map<string, string | undefined>();
  for (const id of tasks.keys()) {
    const path = new Set<string>();
    let task = tasks.get(id);
    let color: string | undefined;
    // Sync can temporarily leave a parent missing or introduce a cycle.
    while (task && !path.has(task.id)) {
      if (colors.has(task.id)) {
        color = colors.get(task.id);
        break;
      }
      path.add(task.id);
      if (task.taskColor) {
        color = task.taskColor;
        break;
      }
      task = task.parentId ? tasks.get(task.parentId) : undefined;
    }
    for (const taskId of path) colors.set(taskId, color);
  }
  return colors;
}

export function lastTaskColor(parts: TextPart[], colors: ReadonlyMap<string, string | undefined>) {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    if (part.kind === 'reference' && colors.has(part.targetId)) return colors.get(part.targetId);
  }
  return undefined;
}

export function backgroundInk(color: string) {
  const rgb = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255);
  const [r, g, b] = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.4 ? '#172e35' : light > 0.179 ? '#000000' : '#ffffff';
}
