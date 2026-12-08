import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Writable } from 'node:stream';
import { createHash, timingSafeEqual } from 'node:crypto';
import { SyncStore } from './sync-store.js';
import { isOperation } from '@my-notes/shared/sync';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { HealthResponse } from '@my-notes/shared/health';
import type { ServerConfig } from './config.js';
import { readApiToken } from './config.js';

export function createApp(
  options: Pick<ServerConfig, 'databasePath' | 'corsOrigins' | 'logFile' | 'apiToken'>,
) {
  const expectedToken = createHash('sha256').update(readApiToken(options.apiToken)).digest();
  const path = options.databasePath;
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const store = new SyncStore(path);
  const logStream = createLogStream(options.logFile);
  const app = Fastify({ logger: { stream: logStream, redact: ['req.headers.authorization'] } });
  app.register(cors, {
    origin: options.corsOrigins,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  app.addHook('preParsing', async (request, reply) => {
    const match = /^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/i.exec(request.headers.authorization ?? '');
    const receivedToken = createHash('sha256')
      .update(match?.[1] ?? '')
      .digest();
    if (!match || !timingSafeEqual(expectedToken, receivedToken))
      return reply
        .header('WWW-Authenticate', 'Bearer realm="my-notes"')
        .code(401)
        .send({ message: 'Нет доступа. Проверьте ключ доступа.' });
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
