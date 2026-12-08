import type { FastifyRequest } from 'fastify';
import type { AuthService, AuthUser, GoogleTokenVerifier } from './auth/auth.js';
import type { BillingService } from './billing/service.js';
import type { PlayApi } from './billing/play.js';
import type { PushVerifier } from './billing/rtdn.js';
import type { Config } from './config.js';
import type { Db } from './db/db.js';
import type { ReportStorage } from './storage/storage.js';
import type { Sealer } from './util/crypto.js';

export interface Deps {
  cfg: Config;
  db: Db;
  auth: AuthService;
  google: GoogleTokenVerifier;
  play: PlayApi;
  billing: BillingService;
  push: PushVerifier;
  storage: ReportStorage;
  sealer: Sealer;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export function currentUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw new Error('route is missing the auth hook');
  return req.user;
}
