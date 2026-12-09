import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createKundali, login, setup, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.close();
});

const inject = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, token?: string, payload?: unknown) =>
  ctx.app.inject({ method, url, headers: token ? bearer(token) : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });

describe('auth', () => {
  it('requires a valid Google ID token and rotates refresh tokens', async () => {
    expect((await inject('POST', '/v1/auth/google', undefined, { idToken: 'bad-token-xxxxxxxxxxxxxxxx' })).statusCode).toBe(401);
    const u = await login(ctx, 'a@example.com');
    const r1 = await inject('POST', '/v1/auth/refresh', undefined, { refreshToken: u.refreshToken });
    expect(r1.statusCode).toBe(200);
    // Re-using the old refresh token revokes the whole family.
    expect((await inject('POST', '/v1/auth/refresh', undefined, { refreshToken: u.refreshToken })).statusCode).toBe(401);
    const newer = (r1.json() as { refreshToken: string }).refreshToken;
    expect((await inject('POST', '/v1/auth/refresh', undefined, { refreshToken: newer })).statusCode).toBe(401);
  });

  it('rejects requests without or with forged access tokens', async () => {
    expect((await inject('GET', '/v1/kundalis')).statusCode).toBe(401);
    expect((await inject('GET', '/v1/kundalis', 'eyJhbGciOiJIUzI1NiJ9.e30.forged')).statusCode).toBe(401);
  });

  it('dev login is refused when disabled', async () => {
    const off = await (await import('./helpers.js')).setup({ DEV_LOGIN_ENABLED: 'false' });
    const r = await off.app.inject({ method: 'POST', url: '/v1/auth/dev', payload: { email: 'x@example.com' } });
    expect(r.statusCode).toBe(404);
    await off.close();
  });

  it('demo login gives each tester a separate random account, and only when enabled', async () => {
    expect((await inject('POST', '/v1/auth/demo')).statusCode).toBe(404);
    const demo = await (await import('./helpers.js')).setup({ DEV_LOGIN_ENABLED: 'false', DEMO_LOGIN_ENABLED: 'true' });
    try {
      const cfg = (await demo.app.inject({ method: 'GET', url: '/v1/config' })).json() as { devLogin: boolean; demoLogin: boolean };
      expect(cfg).toMatchObject({ devLogin: false, demoLogin: true });
      expect((await demo.app.inject({ method: 'POST', url: '/v1/auth/dev', payload: { email: 'victim@example.com' } })).statusCode).toBe(404);
      const a = (await demo.app.inject({ method: 'POST', url: '/v1/auth/demo' })).json() as { user: { id: string; email: string }; accessToken: string };
      const b = (await demo.app.inject({ method: 'POST', url: '/v1/auth/demo' })).json() as { user: { id: string; email: string }; accessToken: string };
      expect(a.user.email).toMatch(/^demo-[0-9a-f]{32}@demo\.taarak\.example$/);
      expect(a.user.id).not.toBe(b.user.id);
      const me = await demo.app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${b.accessToken}` } });
      expect((me.json() as { user: { id: string } }).user.id).toBe(b.user.id);
    } finally {
      await demo.close();
    }
  });

  it('production config refuses unsafe settings', async () => {
    const { loadConfig } = await import('../src/config.js');
    const base = {
      NODE_ENV: 'production', DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(40),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), ACCOUNT_ID_HMAC_SECRET: 'y'.repeat(40),
      STORAGE_MODE: 'gcs', GCS_BUCKET: 'b', PUSH_AUDIENCE: 'a', PUSH_SERVICE_ACCOUNT_EMAIL: 'e', GOOGLE_OAUTH_CLIENT_IDS: 'id',
    };
    expect(() => loadConfig(base)).not.toThrow();
    expect(() => loadConfig({ ...base, DEV_LOGIN_ENABLED: 'true' })).toThrow();
    expect(() => loadConfig({ ...base, PLAY_MODE: 'fake' })).toThrow();
    expect(() => loadConfig({ ...base, DEMO_LOGIN_ENABLED: 'true' })).toThrow();
    expect(() => loadConfig({ ...base, STORAGE_MODE: 'local' })).toThrow();
    expect(() => loadConfig({ ...base, STORAGE_MODE: 'azure', AZURE_STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' })).not.toThrow();
    const key = Buffer.from(JSON.stringify({ client_email: 'play@p.iam.gserviceaccount.com', private_key: 'k' })).toString('base64');
    expect(() => loadConfig({ ...base, PLAY_SERVICE_ACCOUNT_KEY_B64: key })).not.toThrow();
    const bad = Buffer.from('{"secret":"do-not-print"}').toString('base64');
    expect(() => loadConfig({ ...base, PLAY_SERVICE_ACCOUNT_KEY_B64: bad })).toThrow(/^PLAY_SERVICE_ACCOUNT_KEY_B64 is not/);
    expect(() => loadConfig({ ...base, PLAY_SERVICE_ACCOUNT_KEY_B64: bad })).not.toThrow(/do-not-print/);
  });

  it('builds the Azure Blob driver only with a connection string', async () => {
    const { createStorage, AzureBlobStorage } = await import('../src/storage/storage.js');
    const { loadConfig } = await import('../src/config.js');
    const dev = { DATABASE_URL: 'pglite:memory', JWT_SECRET: 'x'.repeat(40), DATA_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), ACCOUNT_ID_HMAC_SECRET: 'y'.repeat(40) };
    expect(() => createStorage(loadConfig({ ...dev, STORAGE_MODE: 'azure' }))).toThrow(/AZURE_STORAGE_CONNECTION_STRING/);
    const s = createStorage(loadConfig({ ...dev, STORAGE_MODE: 'azure', AZURE_STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }));
    expect(s).toBeInstanceOf(AzureBlobStorage);
    await expect(s.get('../escape')).rejects.toThrow('invalid storage key');
  });
});

describe('kundali creation', () => {
  it('searches places in English and Hindi and resolves the historical offset before saving', async () => {
    const u = await login(ctx, 'a@example.com');
    const en = await inject('GET', '/v1/places?q=mumb', u.token);
    expect((en.json() as { results: { name: string }[] }).results[0]!.name).toBe('Mumbai');
    const hi = await inject('GET', `/v1/places?q=${encodeURIComponent('दिल्')}`, u.token);
    expect((hi.json() as { results: { name: string }[] }).results[0]!.name).toBe('Delhi');
    const old = await inject('GET', '/v1/places?q=allahabad', u.token);
    expect((old.json() as { results: { name: string }[] }).results[0]!.name).toBe('Prayagraj');

    const res = await inject('POST', '/v1/places/resolve', u.token, { cityId: 1275339, birthDate: '1943-05-10', birthTime: '10:00' });
    expect(res.json()).toMatchObject({ status: 'ok', timezone: 'Asia/Kolkata', options: [{ offsetMinutes: 390, offsetLabel: 'UTC+06:30' }] });
  });

  it('requires the city to be confirmed, and an explicit choice for ambiguous local times', async () => {
    const u = await login(ctx, 'a@example.com');
    const base = { name: 'X', birthDate: '2023-11-05', birthTime: '01:30', cityId: 5128581 };
    expect((await inject('POST', '/v1/kundalis', u.token, base)).statusCode).toBe(400);
    const amb = await inject('POST', '/v1/kundalis', u.token, { ...base, cityConfirmed: true });
    expect(amb.statusCode).toBe(409);
    expect(amb.json()).toEqual({ error: 'birth_time_ambiguous' });
    const ok = await inject('POST', '/v1/kundalis', u.token, { ...base, cityConfirmed: true, timeChoice: 'later' });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as { utcOffsetMinutes: number }).utcOffsetMinutes).toBe(-300);
    const skipped = await inject('POST', '/v1/kundalis', u.token, { ...base, birthDate: '2024-03-10', birthTime: '02:30', cityConfirmed: true });
    expect(skipped.json()).toEqual({ error: 'birth_time_skipped_by_clock_change' });
  });

  it('chart screen and PDF use the same saved calculation', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const k = (await inject('GET', `/v1/kundalis/${id}`, u.token)).json() as { calc: { lagna: { sign: number }; planets: unknown[]; version: string } };
    expect(k.calc.version).toBe('taarak-calc/1');
    expect(k.calc.planets).toHaveLength(9);
    const stored = await ctx.db.query<{ calc: unknown }>('SELECT calc FROM kundalis WHERE id = $1', [id]);
    expect(stored.rows[0]!.calc).toEqual(k.calc);
    const list = (await inject('GET', '/v1/kundalis', u.token)).json() as { items: { id: string; lagnaSign: number }[] };
    expect(list.items[0]).toMatchObject({ id, lagnaSign: k.calc.lagna.sign });
  });

  it('works with no astrologers online', async () => {
    const u = await login(ctx, 'a@example.com');
    const dir = (await inject('GET', '/v1/astrologers', u.token)).json() as { items: unknown[] };
    expect(dir.items).toHaveLength(0);
    await createKundali(ctx, u.token, 'Still works');
  });
});

describe('consultations and moderation', () => {
  async function approvedAstrologer(email: string, mod: string) {
    const a = await login(ctx, email);
    const prof = await inject('PUT', '/v1/astrologer/profile', a.token, {
      displayName: 'Pandit Test', bio: 'Twenty years of Vedic astrology practice in Varanasi.', languages: ['hi', 'en'], specialties: ['vedic', 'career'], experienceYears: 20,
    });
    expect(prof.json()).toMatchObject({ status: 'pending' });
    const u = await (await inject('GET', '/v1/astrologers', a.token)).json() as { items: unknown[] };
    expect(u.items).toHaveLength(0); // not listed until approved
    const pending = (await inject('GET', '/v1/mod/astrologers?status=pending', mod)).json() as { items: { id: string }[] };
    expect(pending.items.map((p) => p.id)).toContain(a.userId);
    expect((await inject('POST', `/v1/mod/astrologers/${a.userId}/approve`, mod, { note: 'ok' })).statusCode).toBe(200);
    return a;
  }

  it('directory filters, slot booking, inbox, private chat, reports and moderation', async () => {
    const mod = await login(ctx, 'mod@example.com');
    const user = await login(ctx, 'client@example.com');
    const other = await login(ctx, 'other@example.com');
    expect((await inject('GET', '/v1/mod/astrologers', user.token)).statusCode).toBe(403);

    const astro = await approvedAstrologer('astro@example.com', mod.token);
    await inject('PUT', '/v1/astrologer/online', astro.token, { online: true });
    expect(((await inject('GET', '/v1/astrologers?language=hi&specialty=vedic&online=true', user.token)).json() as { items: unknown[] }).items).toHaveLength(1);
    expect(((await inject('GET', '/v1/astrologers?language=ta', user.token)).json() as { items: unknown[] }).items).toHaveLength(0);
    expect(((await inject('GET', '/v1/astrologers?specialty=tarot', user.token)).json() as { items: unknown[] }).items).toHaveLength(0);

    const start = new Date(Date.now() + 2 * 3600000).toISOString();
    const slot = (await inject('POST', '/v1/astrologer/slots', astro.token, { startsAt: start, minutes: 30 })).json() as { id: string };
    expect((await inject('POST', '/v1/astrologer/slots', astro.token, { startsAt: start, minutes: 30 })).statusCode).toBe(409);
    const profile = (await inject('GET', `/v1/astrologers/${astro.userId}`, user.token)).json() as { slots: { id: string }[] };
    expect(profile.slots.map((s) => s.id)).toEqual([slot.id]);

    const booking = (await inject('POST', '/v1/bookings', user.token, { slotId: slot.id, topic: 'Career' })).json() as { id: string };
    expect((await inject('POST', '/v1/bookings', other.token, { slotId: slot.id })).statusCode).toBe(409);
    const inbox = (await inject('GET', '/v1/astrologer/inbox', astro.token)).json() as { items: { id: string; status: string }[] };
    expect(inbox.items[0]).toMatchObject({ id: booking.id, status: 'requested' });

    expect((await inject('POST', `/v1/bookings/${booking.id}/messages`, user.token, { body: 'hello' })).statusCode).toBe(409);
    expect((await inject('POST', `/v1/bookings/${booking.id}/confirm`, user.token)).statusCode).toBe(403);
    expect((await inject('POST', `/v1/bookings/${booking.id}/confirm`, astro.token)).statusCode).toBe(200);
    const sent = (await inject('POST', `/v1/bookings/${booking.id}/messages`, user.token, { body: 'Namaste, my career question' })).json() as { id: number };
    await inject('POST', `/v1/bookings/${booking.id}/messages`, astro.token, { body: 'Namaste! Please share details.' });
    const msgs = (await inject('GET', `/v1/bookings/${booking.id}/messages`, astro.token)).json() as { items: { body: string; mine: boolean }[] };
    expect(msgs.items.map((m) => [m.body, m.mine])).toEqual([['Namaste, my career question', false], ['Namaste! Please share details.', true]]);
    // Private: outsiders and even moderators cannot read the chat directly.
    expect((await inject('GET', `/v1/bookings/${booking.id}/messages`, other.token)).statusCode).toBe(404);
    expect((await inject('GET', `/v1/bookings/${booking.id}/messages`, mod.token)).statusCode).toBe(404);
    // Encrypted at rest.
    const raw = await ctx.db.query<{ body_enc: string }>('SELECT body_enc FROM chat_messages');
    for (const r of raw.rows) expect(r.body_enc).not.toContain('Namaste');

    // Reporting a message makes it visible to moderators through the report only.
    expect((await inject('POST', '/v1/reports', other.token, { targetType: 'message', targetId: String(sent.id), reason: 'spam' })).statusCode).toBe(404);
    const rep = (await inject('POST', '/v1/reports', astro.token, { targetType: 'message', targetId: String(sent.id), reason: 'Abusive language' })).json() as { id: string };
    const open = (await inject('GET', '/v1/mod/reports', mod.token)).json() as { items: { id: string }[] };
    expect(open.items.map((r) => r.id)).toEqual([rep.id]);
    const detail = (await inject('GET', `/v1/mod/reports/${rep.id}`, mod.token)).json() as { content: { body: string } };
    expect(detail.content.body).toBe('Namaste, my career question');
    expect((await inject('POST', `/v1/mod/reports/${rep.id}/resolve`, mod.token, { outcome: 'dismissed', note: 'not abusive' })).statusCode).toBe(200);

    // Report against an astrologer, resolved with suspension, removes them from the directory.
    const rep2 = (await inject('POST', '/v1/reports', user.token, { targetType: 'astrologer', targetId: astro.userId, reason: 'Asked for payment outside the app' })).json() as { id: string };
    await inject('POST', `/v1/mod/reports/${rep2.id}/resolve`, mod.token, { outcome: 'resolved', note: 'confirmed', suspendAstrologer: true });
    expect(((await inject('GET', '/v1/astrologers', user.token)).json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it('declining a booking frees the slot', async () => {
    const mod = await login(ctx, 'mod@example.com');
    const user = await login(ctx, 'client@example.com');
    const astro = await approvedAstrologer('astro@example.com', mod.token);
    const slot = (await inject('POST', '/v1/astrologer/slots', astro.token, { startsAt: new Date(Date.now() + 86400000).toISOString(), minutes: 15 })).json() as { id: string };
    const b = (await inject('POST', '/v1/bookings', user.token, { slotId: slot.id })).json() as { id: string };
    await inject('POST', `/v1/bookings/${b.id}/decline`, astro.token);
    expect((await inject('POST', '/v1/bookings', user.token, { slotId: slot.id })).statusCode).toBe(200);
  });
});

describe('account deletion', () => {
  it('deletes personal data and PDFs, keeps an anonymised purchase record', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = ctx.play.createPurchase({ productId: 'kundali_pdf_export', accountId: u.playAccountId, profileId: id });
    await inject('POST', '/v1/billing/verify', u.token, { kundaliId: id, productId: 'kundali_pdf_export', purchaseToken: token });
    expect((await inject('GET', `/v1/kundalis/${id}/pdf`, u.token)).statusCode).toBe(200);
    expect((await inject('DELETE', '/v1/me', u.token, { confirm: 'nope' })).statusCode).toBe(400);
    expect((await inject('DELETE', '/v1/me', u.token, { confirm: 'DELETE' })).statusCode).toBe(200);
    expect((await inject('GET', '/v1/me', u.token)).statusCode).toBe(401);
    for (const t of ['users', 'kundalis', 'report_unlocks', 'report_files', 'refresh_tokens']) {
      const r = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`);
      expect(r.rows[0]!.n, t).toBe(0);
    }
    const p = await ctx.db.query<{ user_id: string | null; kundali_id: string | null; order_id: string }>('SELECT user_id, kundali_id, order_id FROM purchases');
    expect(p.rows[0]).toMatchObject({ user_id: null, kundali_id: null });
    expect(p.rows[0]!.order_id).toMatch(/^GPA\./);
    expect(await ctx.deps.storage.get(`reports/${u.userId}/`)).toBeNull();
  });

  it('serves the public account-deletion page required by Play', async () => {
    const r = await inject('GET', '/account-deletion');
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('Delete your Taarak account');
    expect(r.body).not.toContain('taarak.in');
    expect(r.body).toContain('https://rahul96a.github.io/taarak/privacy/');
  });
});

describe('logs never contain secrets or personal data', () => {
  it('omits birth details, chat text, purchase tokens and credentials', async () => {
    const u = await login(ctx, 'secret-person@example.com');
    const id = await createKundali(ctx, u.token, 'Ramesh Secretname', { birthDate: '1987-03-21', birthTime: '04:44' });
    const token = ctx.play.createPurchase({ productId: 'kundali_pdf_export', accountId: u.playAccountId, profileId: id });
    await inject('POST', '/v1/billing/verify', u.token, { kundaliId: id, productId: 'kundali_pdf_export', purchaseToken: token });
    await inject('GET', `/v1/places?q=${encodeURIComponent('Porbandar')}`, u.token);
    await inject('POST', '/v1/billing/verify', u.token, { kundaliId: id, productId: 'kundali_pdf_export', purchaseToken: 'zzzz-invalid-token-zzzz' });
    const all = ctx.logs.join('\n');
    expect(ctx.logs.length).toBeGreaterThan(5);
    for (const secret of ['Ramesh', 'Secretname', '1987-03-21', '04:44', token, 'zzzz-invalid', 'Porbandar', u.token, u.refreshToken, 'secret-person']) {
      expect(all, secret).not.toContain(secret);
    }
    // Stored purchase token is encrypted.
    const raw = await ctx.db.query<{ token_enc: string }>('SELECT token_enc FROM purchases');
    expect(raw.rows[0]!.token_enc).not.toContain(token);
  });
});
