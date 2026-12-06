import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SyncStore } from './sync-store.js';
import { isOperation } from '@my-notes/shared/sync';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { HealthResponse } from '@my-notes/shared/health';

export function createApp(options: { databasePath?: string } = {}) {
  const path = options.databasePath ?? process.env.DATABASE_PATH ?? 'data/my-notes.sqlite';
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const store = new SyncStore(path);
  const app = Fastify({ logger: true });
  app.register(cors, {
    origin: (
      process.env.CORS_ORIGINS ??
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost,https://localhost'
    )
      .split(',')
      .map((value) => value.trim()),
    methods: ['GET', 'POST'],
  });
  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'my-notes',
    protocolVersion: 1,
  }));
  app.addHook('onClose', async () => {
    store.close();
  });
  app.post('/sync/operations', async (request, reply) => {
    if (!isOperation(request.body))
      return reply.code(400).send({ message: 'Некорректная операция.' });
    return store.push(request.body);
  });
  app.get('/sync/changes', async (request, reply) => {
    const cursor = (request.query as { cursor?: string }).cursor ?? '0';
    if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
      return reply.code(400).send({ message: 'Некорректная позиция чтения.' });
    return store.pull(cursor);
  });
  return app;
}
