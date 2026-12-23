import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useState } from 'react';
import type { Note } from '@my-notes/shared/notes';
import { noteAlarms } from './note-alarms';

type AlarmStatus = { notifications: boolean; exact: boolean; fullScreen: boolean };
const alarms = registerPlugin<{
  replace(options: { notes: ReturnType<typeof noteAlarms> }): Promise<AlarmStatus>;
  requestAccess(options: { kind: keyof AlarmStatus }): Promise<void>;
}>('NoteAlarms');

export function NoteAlarms({ notes }: { notes: Note[] }) {
  const [status, setStatus] = useState<AlarmStatus>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    let active = true;
    const refresh = () => {
      void alarms.replace({ notes: noteAlarms(notes) }).then(
        (result) => {
          if (active) {
            setStatus(result);
            setError('');
          }
        },
        (reason: unknown) => {
          if (active) setError(`Не удалось настроить будильники: ${String(reason)}`);
        },
      );
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [notes]);
  if (Capacitor.getPlatform() !== 'android') return null;
  async function request(kind: keyof AlarmStatus) {
    try {
      await alarms.requestAccess({ kind });
      setStatus(await alarms.replace({ notes: noteAlarms(notes) }));
    } catch (reason) {
      setError(`Не удалось открыть разрешения будильника: ${String(reason)}`);
    }
  }
  if (!error && (!status || (status.notifications && status.exact && status.fullScreen)))
    return null;
  return (
    <details className="alarm-permissions">
      <summary>
        {error
          ? 'Ошибка настройки будильников'
          : status?.notifications && status.exact
            ? 'Будильник на экране блокировки'
            : 'Будильники не готовы · Разрешения'}
      </summary>
      {error && <p role="alert">{error}</p>}
      {status && !status.notifications && (
        <button type="button" onClick={() => void request('notifications')}>
          Разрешить уведомления будильника
        </button>
      )}
      {status && !status.exact && (
        <button type="button" onClick={() => void request('exact')}>
          Разрешить точные будильники
        </button>
      )}
      {status && !status.fullScreen && (
        <button type="button" onClick={() => void request('fullScreen')}>
          Разрешить будильник на экране блокировки
        </button>
      )}
      {status && (!status.notifications || !status.exact) && (
        <output>Будильники не готовы: разрешите уведомления и точные будильники.</output>
      )}
    </details>
  );
}
