import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './server.js';
const apiToken = 'test-access-key-'.repeat(3);
const authorization = `Bearer ${apiToken}`;

test('health returns the shared protocol and permits the Android origin', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { authorization, origin: 'https://localhost' },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', service: 'my-notes', protocolVersion: 1 });
    assert.equal(response.headers['access-control-allow-origin'], 'https://localhost');
    const rejected = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { authorization, origin: 'https://example.invalid' },
    });
    assert.equal(rejected.headers['access-control-allow-origin'], undefined);
  } finally {
    await app.close();
  }
});

test('all API routes reject absent or invalid credentials before reading a request body', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  try {
    for (const url of ['/health', '/sync/changes', '/unknown']) {
      for (const credential of [
        undefined,
        'Bearer wrong',
        'Basic credentials',
        `Bearer ${apiToken}extra`,
        `Bearer ${apiToken}, Bearer ${apiToken}`,
      ]) {
        const response = await app.inject({
          url,
          headers: {
            origin: 'https://localhost',
            ...(credential ? { authorization: credential } : {}),
          },
        });
        assert.equal(response.statusCode, 401);
        assert.equal(response.headers['www-authenticate'], 'Bearer realm="my-notes"');
        assert.equal(response.headers['access-control-allow-origin'], 'https://localhost');
        assert.equal(JSON.stringify(response.json()).includes(apiToken), false);
      }
    }
    const invalidBody = await app.inject({
      method: 'POST',
      url: '/sync/operations',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    assert.equal(invalidBody.statusCode, 401);
    const changes = await app.inject({ url: '/sync/changes', headers: { authorization } });
    assert.deepEqual(changes.json().changes, []);
    const lowerCase = await app.inject({
      url: '/health',
      headers: { authorization: `bearer ${apiToken}` },
    });
    assert.equal(lowerCase.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('anonymous CORS preflight permits the Authorization header and POST', async () => {
  const app = createApp({
    apiToken,
    corsOrigins: ['https://localhost'],
    logFile: ':none:',
    databasePath: ':memory:',
  });
  try {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/sync/operations',
      headers: {
        origin: 'https://localhost',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    assert.equal(response.statusCode, 204);
    assert.equal(response.headers['access-control-allow-origin'], 'https://localhost');
    assert.match(String(response.headers['access-control-allow-headers']), /Authorization/i);
    assert.match(String(response.headers['access-control-allow-methods']), /POST/);
  } finally {
    await app.close();
  }
});

test('server construction fails closed without a configured secret', () => {
  assert.throws(
    () => createApp({ apiToken: '', corsOrigins: [], logFile: ':none:', databasePath: ':memory:' }),
    /apiToken/,
  );
});
