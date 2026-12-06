import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { HealthResponse } from '@my-notes/shared/health';

export function createApp() {
  const app = Fastify({ logger: true });
  app.register(cors, {
    origin: (
      process.env.CORS_ORIGINS ??
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost,https://localhost'
    )
      .split(',')
      .map((value) => value.trim()),
    methods: ['GET'],
  });
  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'my-notes',
    protocolVersion: 1,
  }));
  return app;
}
