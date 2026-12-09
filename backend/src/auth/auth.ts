import { randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { SignJWT, jwtVerify } from 'jose';
import type { FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { Db, Queryable } from '../db/db.js';
import { hmacHex, randomToken, sha256Hex } from '../util/crypto.js';
import { HttpError, unauthorized } from '../util/errors.js';

export type Role = 'user' | 'astrologer' | 'moderator';

export interface AuthUser {
  id: string;
  role: Role;
  email: string;
  displayName: string;
  locale: 'en' | 'hi';
  playAccountId: string;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

/** Verifies Google Sign-In ID tokens (Credential Manager on Android). */
export interface GoogleTokenVerifier {
  verify(idToken: string): Promise<GoogleIdentity>;
}

export function googleTokenVerifier(clientIds: string[]): GoogleTokenVerifier {
  const client = new OAuth2Client();
  return {
    async verify(idToken) {
      try {
        const ticket = await client.verifyIdToken({ idToken, audience: clientIds });
        const p = ticket.getPayload();
        if (!p?.sub || !p.email || p.email_verified !== true) throw new Error('unverified');
        return { sub: p.sub, email: p.email, name: p.name ?? '' };
      } catch {
        throw unauthorized('invalid_google_token');
      }
    },
  };
}

const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_MS = 60 * 24 * 3600 * 1000;

export class AuthService {
  private readonly key: Uint8Array;

  constructor(
    private readonly cfg: Config,
    private readonly db: Db,
  ) {
    this.key = new TextEncoder().encode(cfg.JWT_SECRET);
  }

  playAccountIdFor(userId: string): string {
    // 64 hex chars: the maximum Play allows for obfuscatedAccountId, and not reversible to the user id.
    return hmacHex(this.cfg.ACCOUNT_ID_HMAC_SECRET, userId);
  }

  async upsertGoogleUser(identity: GoogleIdentity): Promise<AuthUser> {
    return this.db.tx(async (q) => {
      const existing = await q.query<{ id: string }>(
        'SELECT id FROM users WHERE google_sub = $1 OR lower(email) = lower($2) ORDER BY (google_sub = $1) DESC LIMIT 1',
        [identity.sub, identity.email],
      );
      let id = existing.rows[0]?.id;
      if (id) {
        await q.query('UPDATE users SET google_sub = $2, email = $3 WHERE id = $1', [id, identity.sub, identity.email]);
      } else {
        id = randomUUID();
        await q.query(
          'INSERT INTO users (id, google_sub, email, display_name, play_account_id) VALUES ($1, $2, $3, $4, $5)',
          [id, identity.sub, identity.email, identity.name.slice(0, 80), this.playAccountIdFor(id)],
        );
      }
      await this.applyModeratorBootstrap(q, id, identity.email);
      return (await this.loadUser(q, id))!;
    });
  }

  /** Dev/QA only: sign in by e-mail without Google. Disabled (and refused at boot) in production. */
  async upsertDevUser(email: string, name: string): Promise<AuthUser> {
    if (!this.cfg.DEV_LOGIN_ENABLED || this.cfg.NODE_ENV === 'production') throw new HttpError(404, 'not_found');
    return this.upsertGoogleUser({ sub: `dev:${email.toLowerCase()}`, email, name });
  }

  /** A new account with a random, unguessable identity, so demo testers can't reach each other's data. */
  async createDemoUser(): Promise<AuthUser> {
    if (!this.cfg.DEMO_LOGIN_ENABLED || this.cfg.NODE_ENV === 'production') throw new HttpError(404, 'not_found');
    const id = randomUUID().replace(/-/g, '');
    return this.upsertGoogleUser({ sub: `demo:${id}`, email: `demo-${id}@demo.taarak.example`, name: 'Demo user' });
  }

  private async applyModeratorBootstrap(q: Queryable, id: string, email: string): Promise<void> {
    if (this.cfg.MODERATOR_EMAILS.some((m) => m.toLowerCase() === email.toLowerCase())) {
      await q.query(`UPDATE users SET role = 'moderator' WHERE id = $1`, [id]);
    }
  }

  async loadUser(q: Queryable, id: string): Promise<AuthUser | null> {
    const r = await q.query<{ id: string; role: Role; email: string; display_name: string; locale: 'en' | 'hi'; play_account_id: string }>(
      'SELECT id, role, email, display_name, locale, play_account_id FROM users WHERE id = $1',
      [id],
    );
    const u = r.rows[0];
    return u
      ? { id: u.id, role: u.role, email: u.email, displayName: u.display_name, locale: u.locale, playAccountId: u.play_account_id }
      : null;
  }

  async issueSession(userId: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const accessToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setIssuer('taarak')
      .setAudience('taarak-app')
      .setExpirationTime(`${ACCESS_TTL_S}s`)
      .sign(this.key);
    const refreshToken = randomToken(32);
    await this.db.query('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [
      randomUUID(),
      userId,
      sha256Hex(refreshToken),
      new Date(Date.now() + REFRESH_TTL_MS),
    ]);
    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_S };
  }

  /** Rotates a refresh token. Reuse of a revoked token revokes every session of that user. */
  async refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const hash = sha256Hex(refreshToken);
    const userId = await this.db.tx(async (q) => {
      const r = await q.query<{ id: string; user_id: string; expires_at: Date; revoked_at: Date | null }>(
        'SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
        [hash],
      );
      const row = r.rows[0];
      if (!row) throw unauthorized('invalid_refresh_token');
      if (row.revoked_at) {
        await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [row.user_id]);
        return null;
      }
      if (new Date(row.expires_at).getTime() < Date.now()) throw unauthorized('invalid_refresh_token');
      await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id]);
      return row.user_id;
    });
    if (!userId) throw unauthorized('invalid_refresh_token');
    return this.issueSession(userId);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
      sha256Hex(refreshToken),
    ]);
  }

  async authenticate(req: FastifyRequest): Promise<AuthUser> {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    let sub: string | undefined;
    try {
      const { payload } = await jwtVerify(h.slice(7), this.key, { issuer: 'taarak', audience: 'taarak-app', algorithms: ['HS256'] });
      sub = payload.sub;
    } catch {
      throw unauthorized('invalid_access_token');
    }
    if (!sub) throw unauthorized();
    const user = await this.loadUser(this.db, sub);
    if (!user) throw unauthorized('account_not_found');
    return user;
  }
}
