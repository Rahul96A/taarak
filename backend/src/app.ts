import Fastify, { type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { AuthService, googleTokenVerifier, type GoogleTokenVerifier } from './auth/auth.js';
import { FakePlayApi, GooglePlayApi, type PlayApi } from './billing/play.js';
import { googlePushVerifier, staticPushVerifier, type PushVerifier } from './billing/rtdn.js';
import { BillingService } from './billing/service.js';
import { playServiceAccountKey, type Config } from './config.js';
import type { Db } from './db/db.js';
import type { Deps } from './deps.js';
import { loggerOptions } from './logger.js';
import { registerRoutes } from './routes.js';
import { createStorage, type ReportStorage } from './storage/storage.js';
import { Sealer } from './util/crypto.js';
import { HttpError } from './util/errors.js';

export interface BuildOptions {
  cfg: Config;
  db: Db;
  play?: PlayApi;
  google?: GoogleTokenVerifier;
  push?: PushVerifier;
  storage?: ReportStorage;
  logger?: boolean | object;
}

export async function buildApp(opts: BuildOptions): Promise<{ app: FastifyInstance; deps: Deps }> {
  const { cfg, db } = opts;
  const app = Fastify({
    logger: opts.logger ?? loggerOptions(cfg),
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });
  await app.register(helmet, { global: true });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  const sealer = new Sealer(cfg.DATA_ENCRYPTION_KEY);
  const play = opts.play ?? (cfg.PLAY_MODE === 'fake' ? new FakePlayApi() : new GooglePlayApi(cfg.PLAY_PACKAGE_NAME, cfg.PLAY_SERVICE_ACCOUNT_KEY_FILE, playServiceAccountKey(cfg)));
  const auth = new AuthService(cfg, db);
  const deps: Deps = {
    cfg,
    db,
    auth,
    sealer,
    play,
    google: opts.google ?? googleTokenVerifier(cfg.GOOGLE_OAUTH_CLIENT_IDS),
    push:
      opts.push ??
      (cfg.PUSH_AUDIENCE && cfg.PUSH_SERVICE_ACCOUNT_EMAIL
        ? googlePushVerifier(cfg.PUSH_AUDIENCE, cfg.PUSH_SERVICE_ACCOUNT_EMAIL)
        : staticPushVerifier(cfg.JWT_SECRET)),
    storage: opts.storage ?? createStorage(cfg),
    billing: new BillingService(cfg, db, play, sealer, app.log),
  };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.code });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: status === 429 ? 'rate_limited' : 'bad_request' });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'internal' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));

  registerRoutes(app, deps);
  return { app, deps };
}
