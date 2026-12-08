import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { GoogleTokenVerifier } from '../src/auth/auth.js';
import { FakePlayApi } from '../src/billing/play.js';
import type { PushVerifier } from '../src/billing/rtdn.js';
import { loadConfig, type Config } from '../src/config.js';
import { openDb, type Db } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';
import type { Deps } from '../src/deps.js';
import { normalizeName } from '../src/geo/cities.js';
import { LocalStorage } from '../src/storage/storage.js';

export const PUSH_SECRET = 'test-push-secret';

export interface TestCtx {
  app: FastifyInstance;
  deps: Deps;
  db: Db;
  play: FakePlayApi;
  cfg: Config;
  logs: string[];
  close(): Promise<void>;
}

export async function setup(overrides: Partial<Record<string, string>> = {}): Promise<TestCtx> {
  const cfg = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'pglite:memory',
    JWT_SECRET: 'x'.repeat(48),
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    ACCOUNT_ID_HMAC_SECRET: 'h'.repeat(40),
    DEV_LOGIN_ENABLED: 'true',
    PLAY_MODE: 'fake',
    MODERATOR_EMAILS: 'mod@example.com',
    LOG_LEVEL: 'trace',
    ...overrides,
  });
  const db = await openDb(cfg.DATABASE_URL);
  await migrate(db);
  await seedCities(db);
  const play = new FakePlayApi();
  const logs: string[] = [];
  const google: GoogleTokenVerifier = {
    async verify(idToken) {
      if (!idToken.startsWith('google-ok:')) throw Object.assign(new Error('bad'), { statusCode: 401 });
      const email = idToken.slice('google-ok:'.length);
      return { sub: `sub-${email}`, email, name: email.split('@')[0]! };
    },
  };
  const push: PushVerifier = {
    async verify(h) {
      if (h !== `Bearer ${PUSH_SECRET}`) {
        const { unauthorized } = await import('../src/util/errors.js');
        throw unauthorized();
      }
    },
  };
  const storage = new LocalStorage(mkdtempSync(join(tmpdir(), 'taarak-test-')));
  const stream = { write: (line: string) => void logs.push(line) };
  const { app, deps } = await buildApp({
    cfg,
    db,
    play,
    google,
    push,
    storage,
    logger: { ...((await import('../src/logger.js')).loggerOptions(cfg) as object), stream },
  });
  await app.ready();
  return {
    app, deps, db, play, cfg, logs,
    async close() {
      await app.close();
      await db.close();
    },
  };
}

export async function seedCities(db: Db): Promise<void> {
  const cities: [number, string, string, string, string, string, number, number, string, number, string[]][] = [
    [1273294, 'Delhi', 'Delhi', 'Delhi', 'IN', 'India', 28.65195, 77.23149, 'Asia/Kolkata', 11034555, ['दिल्ली']],
    [1275339, 'Mumbai', 'Mumbai', 'Maharashtra', 'IN', 'India', 19.07283, 72.88261, 'Asia/Kolkata', 12691836, ['मुंबई', 'Bombay']],
    [1259425, 'Prayagraj', 'Prayagraj', 'Uttar Pradesh', 'IN', 'India', 25.44478, 81.84322, 'Asia/Kolkata', 1073438, ['Allahabad', 'प्रयागराज']],
    [1259395, 'Porbandar', 'Porbandar', 'Gujarat', 'IN', 'India', 21.64219, 69.60929, 'Asia/Kolkata', 151770, []],
    [5128581, 'New York City', 'New York City', 'New York', 'US', 'United States', 40.71427, -74.00597, 'America/New_York', 8804190, ['New York']],
    [1264527, 'Chennai', 'Chennai', 'Tamil Nadu', 'IN', 'India', 13.08784, 80.27847, 'Asia/Kolkata', 4646732, ['Madras']],
  ];
  for (const [id, name, ascii, admin1, cc, country, lat, lon, tz, pop, alts] of cities) {
    await db.query(
      `INSERT INTO cities (id, name, ascii_name, admin1_name, country_code, country_name, lat, lon, timezone, population)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, name, ascii, admin1, cc, country, lat, lon, tz, pop],
    );
    for (const n of new Set([name, ascii, ...alts].map(normalizeName))) {
      await db.query('INSERT INTO city_names (city_id, name_norm) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, n]);
    }
  }
}

export async function login(ctx: TestCtx, email: string): Promise<{ token: string; userId: string; playAccountId: string; refreshToken: string }> {
  const r = await ctx.app.inject({ method: 'POST', url: '/v1/auth/google', payload: { idToken: `google-ok:${email}` } });
  if (r.statusCode !== 200) throw new Error(`login failed ${r.statusCode} ${r.body}`);
  const b = r.json() as { accessToken: string; refreshToken: string; user: { id: string; playAccountId: string } };
  return { token: b.accessToken, userId: b.user.id, playAccountId: b.user.playAccountId, refreshToken: b.refreshToken };
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export async function createKundali(ctx: TestCtx, token: string, name: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await ctx.app.inject({
    method: 'POST',
    url: '/v1/kundalis',
    headers: bearer(token),
    payload: { name, birthDate: '1990-08-15', birthTime: '06:30', cityId: 1273294, cityConfirmed: true, ...extra },
  });
  if (r.statusCode !== 201) throw new Error(`create kundali failed ${r.statusCode} ${r.body}`);
  return (r.json() as { id: string }).id;
}
