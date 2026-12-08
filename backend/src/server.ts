import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/db.js';
import { migrate } from './db/migrate.js';

const cfg = loadConfig();
const db = await openDb(cfg.DATABASE_URL);
if (cfg.DATABASE_URL.startsWith('pglite:') || process.env.MIGRATE_ON_BOOT === 'true') {
  await migrate(db);
}
const { app } = await buildApp({ cfg, db });

const shutdown = async (): Promise<void> => {
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

await app.listen({ port: cfg.PORT, host: cfg.HOST });
