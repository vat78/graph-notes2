import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalNotes } from '@my-notes/shared/local-notes';
import { SyncClient } from '@my-notes/shared/sync';
import { IndexedDbStore } from '../src/storage/indexeddb.ts';
import { httpTransport } from '../src/sync-transport.ts';
import { readServerToken, saveServerToken, serverRequest } from '../src/server-connection.ts';

const apiToken = 'test-access-key-'.repeat(3);

test('connection and sync requests send Bearer credentials only in the header and reject redirects', async (context) => {
  const calls: { url: string; options: RequestInit }[] = [];
  context.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push({ url: String(url), options });
    return new Response('{}', { status: 200 });
  });
  await serverRequest('https://notes.example.com', apiToken, '/health');
  await serverRequest('https://notes.example.com', apiToken, '/sync/changes?cursor=2');
  await serverRequest('https://notes.example.com', apiToken, '/sync/operations', {
    operationId: 'test',
  });
  for (const { url, options } of calls) {
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${apiToken}`);
    assert.equal(options.redirect, 'error');
    assert.equal(url.includes(apiToken), false);
    assert.equal(options.body?.toString().includes(apiToken) ?? false, false);
  }
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[2].options.method, 'POST');
  assert.equal(new Headers(calls[2].options.headers).get('content-type'), 'application/json');
  const count = calls.length;
  await assert.rejects(serverRequest('https://notes.example.com', '', '/health'), /Укажите ключ/);
  await assert.rejects(
    serverRequest('https://notes.example.com', 'bad\r\nkey', '/health'),
    /Некорректный ключ/,
  );
  assert.equal(calls.length, count);
});

test('credentials persist separately for each server origin and can be removed', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  saveServerToken(storage, 'https://notes.example.com', apiToken);
  assert.equal(readServerToken(storage, 'https://notes.example.com/'), apiToken);
  assert.equal(readServerToken(storage, 'https://other.example.com'), '');
  assert.equal(readServerToken(storage, 'http://notes.example.com'), '');
  assert.equal(readServerToken(storage, 'https://notes.example.com:8443'), '');
  assert.equal(readServerToken(storage, 'invalid'), '');
  saveServerToken(storage, 'https://notes.example.com', '');
  assert.equal(readServerToken(storage, 'https://notes.example.com'), '');
});

test('401 keeps exact local records, pending operations and cursor across reopening', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }));
  const name = `auth-retry-${crypto.randomUUID()}`;
  let notes = new LocalNotes(new IndexedDbStore(name));
  try {
    await notes.initialize();
    await notes.saveNote({
      typeId: 'type-note',
      text: 'offline note awaiting credentials',
      textFormat: 'plain',
    });
    const before = await notes.snapshot();
    const transport = await httpTransport(notes.store, 'https://notes.example.com', apiToken);
    await assert.rejects(
      new SyncClient(notes.store, transport).run(),
      /Нет доступа.*Очередь сохранена/,
    );
    assert.deepEqual(await notes.snapshot(), before);
    await notes.store.close();
    notes = new LocalNotes(new IndexedDbStore(name));
    await notes.initialize();
    assert.deepEqual(await notes.snapshot(), before);
    const reopened = await httpTransport(notes.store, 'https://notes.example.com', apiToken);
    await assert.rejects(new SyncClient(notes.store, reopened).run(), /Нет доступа/);
    assert.deepEqual(await notes.snapshot(), before);
  } finally {
    await notes.store.close();
  }
});
