import { useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { isHealthResponse } from '@my-notes/shared/health';
import './style.css';
import { LocalWorkspace } from './LocalWorkspace';

function App() {
  const [address, setAddress] = useState(import.meta.env.VITE_API_URL ?? 'http://localhost:3000');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function check(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const base = new URL(address.trim());
      if (!['http:', 'https:'].includes(base.protocol))
        throw new Error('Укажите адрес HTTP или HTTPS.');
      const response = await fetch(new URL('/health', base), {
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Сервер ответил HTTP ${response.status}.`);
      const data: unknown = await response.json();
      if (!isHealthResponse(data)) throw new Error('Сервер вернул несовместимый ответ.');
      setResult({ ok: true, text: 'Соединение установлено. Сервер «Мои заметки» работает.' });
    } catch (error) {
      setResult({
        ok: false,
        text:
          error instanceof Error && error.name === 'TimeoutError'
            ? 'Сервер не ответил за 8 секунд.'
            : `Не удалось подключиться. ${error instanceof Error ? error.message : 'Проверьте адрес и сеть.'}`,
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <main>
      <p className="eyebrow">Технический прототип · этап 2</p>
      <h1>Мои заметки</h1>
      <p>Записи сохраняются на устройстве и доступны без связи с сервером.</p>
      <p className="platform">
        Клиент: {Capacitor.getPlatform() === 'android' ? 'Android' : 'браузер'}
      </p>
      <LocalWorkspace />
      <details className="connection">
        <summary>Проверка соединения с сервером</summary>
        <form onSubmit={check}>
          <label htmlFor="server">Адрес сервера</label>
          <input
            id="server"
            type="url"
            required
            value={address}
            disabled={pending}
            onChange={(event) => setAddress(event.target.value)}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
          />
          <button disabled={pending}>{pending ? 'Подключение…' : 'Проверить соединение'}</button>
        </form>
        <div className={result ? (result.ok ? 'result success' : 'result error') : 'result'}>
          <output aria-live="polite">{result?.text}</output>
        </div>
        <p className="hint">
          На телефоне используйте адрес компьютера в общей Wi-Fi сети или USB-подключение через adb
          reverse.
        </p>
      </details>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
