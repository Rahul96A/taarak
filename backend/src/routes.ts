import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { deleteAccount } from './account/delete.js';
import { handleRtdn, type PubSubPush } from './billing/rtdn.js';
import { FakePlayApi } from './billing/play.js';
import { ConsultService, LANGUAGES, SPECIALTIES, requireModerator } from './consult/service.js';
import { currentUser, type Deps } from './deps.js';
import { searchCities } from './geo/cities.js';
import { createKundali, getOwnedKundali, getReportPdf, resolvePlace, toApi } from './kundali/service.js';
import { HttpError, assertUuid, badRequest } from './util/errors.js';

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('invalid_request', r.error.issues.map((i) => i.path.join('.')).join(','));
  return r.data;
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ID = z.object({ id: z.string() });

export function registerRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, auth, billing, cfg } = deps;
  const consult = new ConsultService(db, deps.sealer);
  const authed = { preHandler: async (req: FastifyRequest) => { req.user = await auth.authenticate(req); } };
  const idParam = (req: FastifyRequest): string => {
    const { id } = parse(ID, req.params);
    assertUuid(id);
    return id;
  };

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/v1/config', async () => ({
    productId: cfg.PLAY_PRODUCT_ID,
    devLogin: cfg.DEV_LOGIN_ENABLED,
    demoLogin: cfg.DEMO_LOGIN_ENABLED,
    languages: LANGUAGES,
    specialties: SPECIALTIES,
  }));

  // ---------- Auth ----------
  const authLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  app.post('/v1/auth/google', authLimit, async (req) => {
    const { idToken } = parse(z.object({ idToken: z.string().min(20).max(4096) }), req.body);
    const user = await auth.upsertGoogleUser(await deps.google.verify(idToken));
    return { user, ...(await auth.issueSession(user.id)) };
  });
  app.post('/v1/auth/dev', authLimit, async (req) => {
    if (!cfg.DEV_LOGIN_ENABLED) throw new HttpError(404, 'not_found');
    const b = parse(z.object({ email: z.email().max(200), name: z.string().max(80).default('') }), req.body);
    const user = await auth.upsertDevUser(b.email, b.name);
    return { user, ...(await auth.issueSession(user.id)) };
  });
  app.post('/v1/auth/demo', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async () => {
    const user = await auth.createDemoUser();
    return { user, ...(await auth.issueSession(user.id)) };
  });
  app.post('/v1/auth/refresh', authLimit, async (req) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10).max(200) }), req.body);
    return auth.refresh(refreshToken);
  });
  app.post('/v1/auth/logout', async (req) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10).max(200) }), req.body);
    await auth.logout(refreshToken);
    return { ok: true };
  });

  // ---------- Me ----------
  app.get('/v1/me', authed, async (req) => {
    const user = currentUser(req);
    return { user, astrologerProfile: await consult.myProfile(user), unlockedKundaliIds: await billing.unlockedKundaliIds(user.id) };
  });
  app.patch('/v1/me', authed, async (req) => {
    const user = currentUser(req);
    const b = parse(z.object({ displayName: z.string().trim().min(1).max(80).optional(), locale: z.enum(['en', 'hi']).optional() }), req.body);
    if (b.displayName !== undefined) await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [user.id, b.displayName]);
    if (b.locale !== undefined) await db.query('UPDATE users SET locale = $2 WHERE id = $1', [user.id, b.locale]);
    return { user: await auth.loadUser(db, user.id) };
  });
  app.delete('/v1/me', authed, async (req) => {
    const user = currentUser(req);
    parse(z.object({ confirm: z.literal('DELETE') }), req.body);
    await deleteAccount(db, deps.storage, user.id);
    req.log.info('account deleted');
    return { ok: true };
  });

  // ---------- Places ----------
  app.get('/v1/places', authed, async (req) => {
    const { q } = parse(z.object({ q: z.string().max(80) }), req.query);
    return { results: await searchCities(db, q) };
  });
  app.post('/v1/places/resolve', authed, async (req) => {
    const b = parse(z.object({ cityId: z.number().int().positive(), birthDate: DATE, birthTime: TIME }), req.body);
    return resolvePlace(db, b.cityId, b.birthDate, b.birthTime);
  });

  // ---------- Kundali ----------
  app.post('/v1/kundalis', authed, async (req, reply) => {
    const user = currentUser(req);
    const b = parse(
      z.object({
        name: z.string().trim().min(1).max(80),
        gender: z.enum(['male', 'female', 'other', 'unspecified']).default('unspecified'),
        birthDate: DATE,
        birthTime: TIME,
        cityId: z.number().int().positive(),
        cityConfirmed: z.literal(true),
        timeChoice: z.enum(['earlier', 'later']).optional(),
      }),
      req.body,
    );
    const year = Number(b.birthDate.slice(0, 4));
    if (year < 1800 || year > new Date().getUTCFullYear() + 1) throw badRequest('birth_year_out_of_range');
    const k = await createKundali(db, user.id, b);
    reply.code(201);
    return toApi(k, 'locked');
  });
  app.get('/v1/kundalis', authed, async (req) => {
    const user = currentUser(req);
    const r = await db.query<{ id: string; name: string; birth_date: string; place_label: string; created_at: Date; lagna: number; moon: number; access: string }>(
      `SELECT k.id, k.name, k.birth_date, k.place_label, k.created_at,
              (k.calc->'lagna'->>'sign')::int AS lagna,
              (SELECT (p->>'sign')::int FROM jsonb_array_elements(k.calc->'planets') p WHERE p->>'id' = 'moon') AS moon,
              CASE WHEN EXISTS (SELECT 1 FROM report_unlocks u WHERE u.kundali_id = k.id AND u.revoked_at IS NULL) THEN 'unlocked'
                   WHEN EXISTS (SELECT 1 FROM purchases p WHERE p.kundali_id = k.id AND p.state = 'pending') THEN 'pending'
                   ELSE 'locked' END AS access
         FROM kundalis k WHERE k.user_id = $1 ORDER BY k.created_at DESC`,
      [user.id],
    );
    return {
      items: r.rows.map((k) => ({
        id: k.id, name: k.name, birthDate: k.birth_date, placeLabel: k.place_label, createdAt: new Date(k.created_at).toISOString(),
        lagnaSign: k.lagna, moonSign: k.moon, report: { access: k.access },
      })),
    };
  });
  app.get('/v1/kundalis/:id', authed, async (req) => {
    const user = currentUser(req);
    const k = await getOwnedKundali(db, user.id, idParam(req));
    return toApi(k, await billing.access(user.id, k.id));
  });
  app.delete('/v1/kundalis/:id', authed, async (req) => {
    const user = currentUser(req);
    const k = await getOwnedKundali(db, user.id, idParam(req));
    await deps.storage.deletePrefix(`reports/${user.id}/${k.id}/`);
    await db.query('DELETE FROM kundalis WHERE id = $1 AND user_id = $2', [k.id, user.id]);
    return { ok: true };
  });
  app.get('/v1/kundalis/:id/pdf', { ...authed, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply: FastifyReply) => {
    const user = currentUser(req);
    const { lang } = parse(z.object({ lang: z.enum(['en', 'hi']).default('en') }), req.query);
    const k = await getOwnedKundali(db, user.id, idParam(req));
    if ((await billing.access(user.id, k.id)) !== 'unlocked') throw new HttpError(402, 'report_locked');
    const pdf = await getReportPdf(db, deps.storage, k, lang);
    reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Length', String(pdf.length))
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="taarak-kundali-${k.id.slice(0, 8)}-${lang}.pdf"`);
    return reply.send(pdf);
  });

  // ---------- Billing ----------
  app.post('/v1/billing/prepare', authed, async (req) => {
    const { kundaliId } = parse(z.object({ kundaliId: z.uuid() }), req.body);
    return billing.prepare(currentUser(req), kundaliId);
  });
  app.post('/v1/billing/verify', { ...authed, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const b = parse(z.object({ kundaliId: z.uuid(), productId: z.string().max(100), purchaseToken: z.string().min(10).max(4096) }), req.body);
    return billing.verify(currentUser(req), b);
  });
  app.post('/v1/billing/rtdn', async (req) => {
    await deps.push.verify(req.headers.authorization);
    const result = await handleRtdn(db, billing, cfg.PLAY_PACKAGE_NAME, req.body as PubSubPush);
    return { result };
  });
  app.post('/internal/jobs/reconcile', async (req) => {
    await deps.push.verify(req.headers.authorization);
    return billing.reconcile(Date.now() - 30 * 24 * 3600 * 1000);
  });

  // ---------- Astrologers ----------
  app.get('/v1/astrologers', authed, async (req) => {
    const f = parse(
      z.object({ language: z.enum(LANGUAGES).optional(), specialty: z.enum(SPECIALTIES).optional(), online: z.enum(['true', 'false']).optional() }),
      req.query,
    );
    return { items: await consult.directory({ language: f.language, specialty: f.specialty, onlineOnly: f.online === 'true' }) };
  });
  app.get('/v1/astrologers/:id', authed, async (req) => consult.publicProfile(idParam(req)));

  app.put('/v1/astrologer/profile', authed, async (req) => {
    const b = parse(
      z.object({
        displayName: z.string().trim().min(2).max(60),
        bio: z.string().trim().min(20).max(1500),
        languages: z.array(z.enum(LANGUAGES)).min(1).max(6),
        specialties: z.array(z.enum(SPECIALTIES)).min(1).max(6),
        experienceYears: z.number().int().min(0).max(80),
      }),
      req.body,
    );
    return consult.upsertProfile(currentUser(req), b);
  });
  app.put('/v1/astrologer/online', authed, async (req) => {
    const { online } = parse(z.object({ online: z.boolean() }), req.body);
    await consult.setOnline(currentUser(req), online);
    return { online };
  });
  app.get('/v1/astrologer/slots', authed, async (req) => ({ items: await consult.mySlots(currentUser(req)) }));
  app.post('/v1/astrologer/slots', authed, async (req) => {
    const b = parse(z.object({ startsAt: z.iso.datetime({ offset: true }), minutes: z.union([z.literal(15), z.literal(30), z.literal(45), z.literal(60)]) }), req.body);
    return consult.addSlot(currentUser(req), new Date(b.startsAt), b.minutes);
  });
  app.delete('/v1/astrologer/slots/:id', authed, async (req) => {
    await consult.cancelSlot(currentUser(req), idParam(req));
    return { ok: true };
  });
  app.get('/v1/astrologer/inbox', authed, async (req) => ({ items: await consult.listBookings(currentUser(req), 'astrologer') }));

  // ---------- Bookings & chat ----------
  app.post('/v1/bookings', authed, async (req) => {
    const b = parse(z.object({ slotId: z.uuid(), topic: z.string().trim().max(300).default('') }), req.body);
    return consult.book(currentUser(req), b.slotId, b.topic);
  });
  app.get('/v1/bookings', authed, async (req) => ({ items: await consult.listBookings(currentUser(req), 'client') }));
  app.post('/v1/bookings/:id/:action', authed, async (req) => {
    const { id, action } = parse(z.object({ id: z.string(), action: z.enum(['confirm', 'decline', 'cancel', 'complete']) }), req.params);
    assertUuid(id);
    return consult.transition(currentUser(req), id, action);
  });
  app.get('/v1/bookings/:id/messages', authed, async (req) => {
    const { after } = parse(z.object({ after: z.coerce.number().int().min(0).default(0) }), req.query);
    return { items: await consult.messages(currentUser(req), idParam(req), after) };
  });
  app.post('/v1/bookings/:id/messages', { ...authed, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
    return consult.send(currentUser(req), idParam(req), body);
  });
  app.post('/v1/reports', authed, async (req) => {
    const b = parse(z.object({ targetType: z.enum(['astrologer', 'message', 'booking']), targetId: z.string().max(64), reason: z.string().trim().min(3).max(1000) }), req.body);
    return consult.report(currentUser(req), b.targetType, b.targetId, b.reason);
  });

  // ---------- Moderation ----------
  const modOnly = { preHandler: async (req: FastifyRequest) => { req.user = await auth.authenticate(req); requireModerator(req.user); } };
  app.get('/v1/mod/astrologers', modOnly, async (req) => {
    const { status } = parse(z.object({ status: z.enum(['pending', 'approved', 'rejected', 'suspended']).default('pending') }), req.query);
    return { items: await consult.modProfiles(status) };
  });
  app.post('/v1/mod/astrologers/:id/:decision', modOnly, async (req) => {
    const { id, decision } = parse(z.object({ id: z.string(), decision: z.enum(['approve', 'reject', 'suspend']) }), req.params);
    assertUuid(id);
    const { note } = parse(z.object({ note: z.string().max(500).default('') }), req.body ?? {});
    return consult.moderateProfile(currentUser(req), id, decision, note);
  });
  app.get('/v1/mod/reports', modOnly, async (req) => {
    const { status } = parse(z.object({ status: z.enum(['open', 'resolved', 'dismissed']).default('open') }), req.query);
    return { items: await consult.modReports(status) };
  });
  app.get('/v1/mod/reports/:id', modOnly, async (req) => consult.modReportDetail(idParam(req)));
  app.post('/v1/mod/reports/:id/resolve', modOnly, async (req) => {
    const b = parse(z.object({ outcome: z.enum(['resolved', 'dismissed']), note: z.string().max(500).default(''), suspendAstrologer: z.boolean().default(false) }), req.body);
    return consult.resolveReport(currentUser(req), idParam(req), b.outcome, b.note, b.suspendAstrologer);
  });

  // ---------- Public pages required by Play ----------
  app.get('/account-deletion', async (_req, reply) => {
    reply.type('text/html; charset=utf-8');
    return accountDeletionHtml(cfg.PRIVACY_CONTACT_EMAIL, cfg.PRIVACY_POLICY_URL);
  });

  // ---------- Local QA only: drive the fake Play backend ----------
  if (deps.play instanceof FakePlayApi && cfg.NODE_ENV !== 'production') {
    const fake = deps.play;
    app.post('/dev/play/purchase', authed, async (req) => {
      const b = parse(z.object({ productId: z.string(), obfuscatedAccountId: z.string(), obfuscatedProfileId: z.string(), pending: z.boolean().default(false) }), req.body);
      return { purchaseToken: fake.createPurchase({ productId: b.productId, accountId: b.obfuscatedAccountId, profileId: b.obfuscatedProfileId, pending: b.pending }) };
    });
    app.post('/dev/play/:action', async (req) => {
      const { action } = parse(z.object({ action: z.enum(['complete', 'cancel', 'refund']) }), req.params);
      const { purchaseToken } = parse(z.object({ purchaseToken: z.string() }), req.body);
      if (action === 'complete') fake.completePending(purchaseToken);
      if (action === 'cancel') fake.cancelPending(purchaseToken);
      if (action === 'refund') fake.refund(purchaseToken);
      return { ok: true };
    });
    app.get('/dev/play/owned', authed, async (req) => {
      const user = currentUser(req);
      const items = [...fake.purchases.entries()]
        .filter(([, p]) => p.obfuscatedExternalAccountId === user.playAccountId && p.consumptionState === 0 && p.purchaseState !== 1)
        .map(([token, p]) => ({ purchaseToken: token, productId: p.productId, obfuscatedProfileId: p.obfuscatedExternalProfileId, pending: p.purchaseState === 2 }));
      return { items };
    });
    app.post('/dev/play/consume', authed, async (req) => {
      const { purchaseToken, productId } = parse(z.object({ purchaseToken: z.string(), productId: z.string() }), req.body);
      await fake.consume(productId, purchaseToken).catch(() => undefined);
      return { ok: true };
    });
  }
}

const esc = (v: string): string => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function accountDeletionHtml(contactEmail: string | undefined, privacyUrl: string): string {
  const offApp = contactEmail
    ? `e-mail <a href="mailto:${esc(contactEmail)}?subject=Account%20deletion">${esc(contactEmail)}</a> from the Google account you sign in with`
    : 'write to the contact e-mail shown on the Taarak listing in Google Play, from the Google account you sign in with';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Taarak - Delete your account</title><style>body{font-family:system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#1F1B3A;line-height:1.55}h1{color:#2B2160}</style></head>
<body><h1>Delete your Taarak account</h1>
<p><b>In the app:</b> open <i>Profile &rarr; Delete account</i>, type DELETE and confirm. Deletion is immediate.</p>
<p><b>Without the app:</b> ${offApp}. We verify ownership and delete within 30 days.</p>
<h2>What is deleted</h2><ul><li>Your profile and sign-in identifiers</li><li>All Kundalis, birth details and generated PDF reports</li><li>Bookings and chat messages, and your astrologer profile if you have one</li></ul>
<h2>What is kept</h2><p>Records of Google Play purchases (order id, amount, date) are kept for up to 8 years for tax and refund obligations, with your name, e-mail and birth details removed.</p>
<p>हिंदी: ऐप में <i>प्रोफ़ाइल &rarr; खाता हटाएँ</i> चुनें। आपकी कुंडलियाँ, जन्म विवरण, PDF, बुकिंग और चैट तुरंत हटा दिए जाते हैं।</p>
<p><a href="${esc(privacyUrl)}">Privacy policy</a></p>
</body></html>`;
}
