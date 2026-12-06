import {
  isRecord,
  type ChangePage,
  type PushResult,
  type ServerChange,
  type SyncTransport,
} from '@my-notes/shared/sync';
import type { ChangeOperation, LocalStore } from '@my-notes/shared/notes';

function isChange(value: unknown): value is ServerChange {
  if (!value || typeof value !== 'object') return false;
  const c = value as ServerChange;
  return (
    Number.isSafeInteger(c.sequence) &&
    c.sequence > 0 &&
    ['note', 'noteType'].includes(c.entity) &&
    isRecord(c.record, c.entity) &&
    typeof c.record.revisionId === 'string' &&
    !!c.record.revisionId
  );
}
export async function httpTransport(store: LocalStore, address: string): Promise<SyncTransport> {
  const base = new URL(address.trim());
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
    throw new Error('Укажите адрес сервера HTTP или HTTPS без пароля.');
  await store.transaction(async (tx) => {
    const previous = await tx.getMeta('syncServer');
    if (previous && previous !== base.origin)
      throw new Error(
        'Эта локальная копия уже связана с другим сервером. Для другого сервера используйте отдельную копию данных.',
      );
  });
  async function request(path: string, operation?: ChangeOperation): Promise<unknown> {
    const response = await fetch(new URL(path, base), {
      method: operation ? 'POST' : 'GET',
      headers: operation ? { 'Content-Type': 'application/json' } : undefined,
      body: operation ? JSON.stringify(operation) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Сервер ответил HTTP ${response.status}. Очередь сохранена.`);
    return response.json();
  }
  return {
    push: async (operation) => {
      const value = await request('/sync/operations', operation);
      if (value && typeof value === 'object') {
        const result = value as PushResult;
        if (
          (result.status === 'accepted' && isChange(result.change)) ||
          (result.status === 'conflict' &&
            (result.current === null || isRecord(result.current, operation.entity))) ||
          (result.status === 'rejected' && typeof result.message === 'string')
        )
          return result;
      }
      throw new Error('Несовместимое подтверждение сервера. Очередь сохранена.');
    },
    pull: async (cursor) => {
      const value = await request(`/sync/changes?cursor=${encodeURIComponent(cursor)}`);
      if (value && typeof value === 'object') {
        const page = value as ChangePage;
        if (
          typeof page.cursor === 'string' &&
          typeof page.hasMore === 'boolean' &&
          Array.isArray(page.changes) &&
          page.changes.every(isChange)
        ) {
          await store.transaction(async (tx) => {
            const previous = await tx.getMeta('syncServer');
            if (previous && previous !== base.origin)
              throw new Error('Локальная копия связана с другим сервером.');
            await tx.putMeta('syncServer', base.origin);
          });
          return page;
        }
      }
      throw new Error('Несовместимая страница изменений сервера.');
    },
  };
}
