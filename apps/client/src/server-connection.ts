import { Capacitor, registerPlugin } from '@capacitor/core';

const localNetwork = registerPlugin<{
  ensureAccess(options: { hostname: string; requestPermission: boolean }): Promise<void>;
}>('LocalNetwork');

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function serverUrl(address: string): URL {
  const base = new URL(address.trim());
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
    throw new Error('Укажите адрес сервера HTTP или HTTPS без пароля.');
  return base;
}

function tokenKey(address: string): string | undefined {
  try {
    return `serverApiToken:${serverUrl(address).origin}`;
  } catch {
    return undefined;
  }
}

export function readServerToken(storage: SettingsStorage, address: string): string {
  const key = tokenKey(address);
  return key ? (storage.getItem(key) ?? '') : '';
}

export function saveServerToken(storage: SettingsStorage, address: string, token: string): void {
  const key = tokenKey(address);
  if (!key) return;
  if (token) storage.setItem(key, token);
  else storage.removeItem(key);
}

export async function serverRequest(
  address: string,
  apiToken: string,
  path: string,
  body?: unknown,
  requestLocalNetwork = false,
): Promise<Response> {
  const base = serverUrl(address);
  const token = apiToken.trim();
  if (!token) throw new Error('Укажите ключ доступа к серверу.');
  if (!/^[A-Za-z0-9._~+/-]{32,256}={0,2}$/.test(token))
    throw new Error('Некорректный ключ доступа. Скопируйте apiToken из конфигурации сервера.');
  if (Capacitor.getPlatform() === 'android') {
    await localNetwork.ensureAccess({
      hostname: base.hostname,
      requestPermission: requestLocalNetwork,
    });
  }
  const response = await fetch(new URL(path, base), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 401) throw new Error('Нет доступа. Проверьте ключ доступа.');
  if (!response.ok) throw new Error(`Сервер ответил HTTP ${response.status}.`);
  return response;
}
