import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';

test('health returns the shared protocol and permits the Android origin', async () => {
  const app = createApp({
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://localhost' },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', service: 'my-notes', protocolVersion: 1 });
    assert.equal(response.headers['access-control-allow-origin'], 'https://localhost');
    const rejected = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://example.invalid' },
    });
    assert.equal(rejected.headers['access-control-allow-origin'], undefined);
  } finally {
    await app.close();
  }
});
