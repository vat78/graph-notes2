import { parseArgs } from 'node:util';
import { createApp } from './server.js';
import { loadConfig } from './config.js';

// Passenger loads this module with require(), so startup must not use top-level await.
async function main() {
  try {
    const { values } = parseArgs({ options: { config: { type: 'string' } } });
    const config = loadConfig(values.config);
    const app = createApp(config);
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        void app.close();
      });
    }
    try {
      await app.listen({
        port: config.port,
        host: config.host,
      });
    } catch (error) {
      app.log.error(error);
      await app.close();
      process.exitCode = 1;
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}

void main();
