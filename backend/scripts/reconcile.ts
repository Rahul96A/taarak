/**
 * One reconcile pass, for schedulers that run a command instead of calling an HTTP endpoint
 * (for example an Azure Container Apps scheduled job):
 *
 *   node dist/scripts/reconcile.js
 *
 * It does the same work as POST /internal/jobs/reconcile: applies refunds Play reports as voided,
 * consumes purchases whose unlock is saved but whose consume failed, and settles pending payments.
 * The log shows only counts.
 */
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/db.js';

const cfg = loadConfig();
const db = await openDb(cfg.DATABASE_URL);
const { app, deps } = await buildApp({ cfg, db });
try {
  const result = await deps.billing.reconcile(Date.now() - 30 * 24 * 3600 * 1000);
  app.log.info({ result }, 'reconcile finished');
} catch (err) {
  app.log.error({ err }, 'reconcile failed');
  process.exitCode = 1;
} finally {
  await app.close();
  await db.close();
}
