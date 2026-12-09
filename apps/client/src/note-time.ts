import type { Note } from '@my-notes/shared/notes';

export type NotePeriod = { startedAt: string; timestamp: string };

export function localDate(value = new Date()): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
export function localDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${localDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
}
export function durationLabel(start: string, end: string): string {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return 'Проверьте интервал';
  return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}
export function noteTimeLabel(note: Note): string {
  const end = new Date(note.timestamp).toLocaleString('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  if (!note.startedAt) return `${end} · начало не задано`;
  const start = new Date(note.startedAt).toLocaleString('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  return `${start} — ${end} · ${durationLabel(note.startedAt, note.timestamp)}`;
}
