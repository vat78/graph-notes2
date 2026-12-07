import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Writable } from 'node:stream';
import { SyncStore } from './sync-store.js';
import { isOperation } from '@my-notes/shared/sync';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { HealthResponse } from '@my-notes/shared/health';
import type { ServerConfig } from './config.js';

export function createApp(options: Pick<ServerConfig, 'databasePath' | 'corsOrigins' | 'logFile'>) {
  const path = options.databasePath;
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const store = new SyncStore(path);
  const logStream = createLogStream(options.logFile);
  const app = Fastify({ logger: { stream: logStream } });
  app.register(cors, {
    origin: options.corsOrigins,
    methods: ['GET', 'POST'],
  });
  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'my-notes',
    protocolVersion: 1,
  }));
  app.addHook('onClose', async () => {
    store.close();
    if (logStream !== process.stdout) await new Promise<void>((resolve) => logStream.end(resolve));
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

function createLogStream(filePath: string): Writable {
  if (filePath === ':none:') return process.stdout;
  mkdirSync(dirname(filePath), { recursive: true });
  const fileStream = createWriteStream(filePath, { flags: 'a' });
  return new Writable({
    write(chunk, _encoding, callback) {
      fileStream.write(chunk);
      process.stdout.write(chunk);
      callback();
    },
    final(callback) {
      fileStream.end(callback);
    },
  });
}
