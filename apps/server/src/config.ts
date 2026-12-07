import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
  corsOrigins: string[];
  logFile: string;
  apiToken: string;
}

export function loadConfig(filePath?: string): ServerConfig {
  const localPath = fileURLToPath(new URL('../config.local.json', import.meta.url));
  const configPath = resolve(
    filePath ??
      (existsSync(localPath)
        ? localPath
        : fileURLToPath(new URL('../config.json', import.meta.url))),
  );
  try {
    const value: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Ожидается JSON-объект.');
    const config = value as Record<string, unknown>;
    const keys = ['host', 'port', 'databasePath', 'corsOrigins', 'logFile', 'apiToken'];
    for (const key of Object.keys(config)) {
      if (!keys.includes(key)) throw new Error(`Неизвестная настройка: ${key}.`);
    }
    for (const key of ['host', 'databasePath', 'logFile'] as const) {
      if (typeof config[key] !== 'string' || !config[key].trim())
        throw new Error(`${key}: ожидается непустая строка.`);
    }
    if (
      typeof config.port !== 'number' ||
      !Number.isInteger(config.port) ||
      config.port < 1 ||
      config.port > 65535
    )
      throw new Error('port: ожидается целое число от 1 до 65535.');
    if (
      !Array.isArray(config.corsOrigins) ||
      !config.corsOrigins.every(
        (origin: unknown) => typeof origin === 'string' && isHttpOrigin(origin),
      )
    )
      throw new Error(
        'corsOrigins: ожидается массив HTTP/HTTPS origins без пути и завершающего /.',
      );

    const directory = dirname(configPath);
    const databasePath = config.databasePath as string;
    const logFile = config.logFile as string;
    const apiToken = readApiToken(config.apiToken);
    return {
      host: config.host as string,
      port: config.port,
      databasePath: databasePath === ':memory:' ? databasePath : resolve(directory, databasePath),
      corsOrigins: config.corsOrigins as string[],
      logFile: logFile === ':none:' ? logFile : resolve(directory, logFile),
      apiToken,
    };
  } catch (error) {
    throw new Error(
      `Не удалось загрузить конфигурацию ${configPath}: ${(error as Error).message}`,
      {
        cause: error,
      },
    );
  }
}

export function readApiToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._~+/-]{32,256}={0,2}$/.test(value))
    throw new Error('apiToken: укажите случайный ключ доступа (32–256 символов Bearer token).');
  return value;
}

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}
