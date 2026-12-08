import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadConfig } from './config.js';
import { createApp } from './server.js';

const settings = {
  host: '127.0.0.1',
  port: 3100,
  databasePath: 'storage/server.sqlite',
  corsOrigins: ['https://notes.example.com'],
  logFile: 'logs/server.log',
  apiToken: 'test-access-key-'.repeat(3),
};

test('the checked-in config is a template and refuses to start without a secret', () => {
  const template = fileURLToPath(new URL('../config.json', import.meta.url));
  assert.throws(() => loadConfig(template), /apiToken/);
});

test('config paths use the config directory and configure SQLite, CORS and logging', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'notes-config-'));
  const filePath = join(directory, 'config.json');
  writeFileSync(filePath, JSON.stringify(settings));
  const config = loadConfig(filePath);
  assert.equal(config.databasePath, join(directory, settings.databasePath));
  assert.equal(config.logFile, join(directory, settings.logFile));
  const app = createApp(config);
  try {
    const allowed = await app.inject({
      url: '/health',
      headers: { authorization: `Bearer ${settings.apiToken}`, origin: settings.corsOrigins[0] },
    });
    assert.equal(allowed.statusCode, 200);
    assert.equal(allowed.headers['access-control-allow-origin'], settings.corsOrigins[0]);
    const denied = await app.inject({
      url: '/health',
      headers: { authorization: `Bearer ${settings.apiToken}`, origin: 'https://localhost' },
    });
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
    assert.deepEqual(
      (
        await app.inject({
          url: '/sync/changes',
          headers: { authorization: `Bearer ${settings.apiToken}` },
        })
      ).json().changes,
      [],
    );
  } finally {
    await app.close();
    try {
      assert.ok(existsSync(config.databasePath));
      assert.match(readFileSync(config.logFile, 'utf8'), /request completed/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

test('absolute paths, memory database, console logging and empty CORS list are supported', () => {
  const directory = mkdtempSync(join(tmpdir(), 'notes-config-'));
  const filePath = join(directory, 'config.json');
  try {
    const absolute = {
      ...settings,
      databasePath: join(directory, 'db.sqlite'),
      logFile: join(directory, 'server.log'),
    };
    writeFileSync(filePath, JSON.stringify(absolute));
    assert.deepEqual(loadConfig(filePath), absolute);
    const special = { ...settings, databasePath: ':memory:', logFile: ':none:', corsOrigins: [] };
    writeFileSync(filePath, JSON.stringify(special));
    assert.deepEqual(loadConfig(filePath), special);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('missing, malformed and invalid configs fail with the file path and setting name', () => {
  const directory = mkdtempSync(join(tmpdir(), 'notes-config-'));
  const filePath = join(directory, 'config.json');
  try {
    assert.throws(() => loadConfig(filePath), /config\.json.*ENOENT/);
    writeFileSync(filePath, '{');
    assert.throws(() => loadConfig(filePath), /Не удалось загрузить конфигурацию.*config\.json/);
    for (const value of [null, [], 'config']) {
      writeFileSync(filePath, JSON.stringify(value));
      assert.throws(() => loadConfig(filePath), /JSON-объект/);
    }
    const invalid = [
      ['apiToken', undefined],
      ['apiToken', ''],
      ['apiToken', 'short'],
      ['apiToken', 'word '.repeat(10)],
      ['host', undefined],
      ['host', ''],
      ['host', 42],
      ['port', undefined],
      ['port', '3000'],
      ['port', 0],
      ['port', 65536],
      ['port', 1.5],
      ['databasePath', undefined],
      ['databasePath', ' '],
      ['logFile', undefined],
      ['logFile', null],
      ['corsOrigins', undefined],
      ['corsOrigins', '*'],
      ['corsOrigins', [null]],
      ['corsOrigins', ['https://example.com/']],
      ['corsOrigins', ['https://example.com/path']],
      ['corsOrigins', ['*']],
      ['corsOrigins', ['ftp://example.com']],
      ['corsOrigins', ['https://user:password@example.com']],
      ['corsOrigin', ['https://example.com']],
    ] as const;
    for (const [key, value] of invalid) {
      writeFileSync(filePath, JSON.stringify({ ...settings, [key]: value }));
      assert.throws(() => loadConfig(filePath), new RegExp(`config\\.json:.*${key}`));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
