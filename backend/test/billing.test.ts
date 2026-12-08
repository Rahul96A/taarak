import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PUSH_SECRET, bearer, createKundali, login, setup, type TestCtx } from './helpers.js';

const PRODUCT = 'kundali_pdf_export';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.close();
});

async function report(token: string, id: string): Promise<string> {
  const r = await ctx.app.inject({ method: 'GET', url: `/v1/kundalis/${id}`, headers: bearer(token) });
  return (r.json() as { report: { access: string } }).report.access;
}

async function pdf(token: string, id: string, lang = 'en') {
  return ctx.app.inject({ method: 'GET', url: `/v1/kundalis/${id}/pdf?lang=${lang}`, headers: bearer(token) });
}

async function buy(token: string, playAccountId: string, kundaliId: string, pending = false): Promise<string> {
  const prep = await ctx.app.inject({ method: 'POST', url: '/v1/billing/prepare', headers: bearer(token), payload: { kundaliId } });
  expect(prep.statusCode).toBe(200);
  const p = prep.json() as { access: string; obfuscatedAccountId: string; obfuscatedProfileId: string; productId: string };
  expect(p.access).toBe('locked');
  expect(p.obfuscatedAccountId).toBe(playAccountId);
  expect(p.obfuscatedProfileId).toBe(kundaliId);
  return ctx.play.createPurchase({ productId: p.productId, accountId: p.obfuscatedAccountId, profileId: p.obfuscatedProfileId, pending });
}

function verify(token: string, kundaliId: string, purchaseToken: string, productId = PRODUCT) {
  return ctx.app.inject({ method: 'POST', url: '/v1/billing/verify', headers: bearer(token), payload: { kundaliId, productId, purchaseToken } });
}

function rtdn(messageId: string, payload: unknown) {
  return ctx.app.inject({
    method: 'POST',
    url: '/v1/billing/rtdn',
    headers: { authorization: `Bearer ${PUSH_SECRET}` },
    payload: { message: { messageId, data: Buffer.from(JSON.stringify(payload)).toString('base64') } },
  });
}

describe('₹100 PDF export', () => {
  it('creating, viewing and saving a Kundali is free; the PDF is locked until purchase', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    expect(await report(u.token, id)).toBe('locked');
    const r = await pdf(u.token, id);
    expect(r.statusCode).toBe(402);
    expect(r.json()).toEqual({ error: 'report_locked' });
  });

  it('verifies with Play, saves the unlock, then consumes', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id);
    const r = await verify(u.token, id, token);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'unlocked', consumed: true });
    expect(ctx.play.purchases.get(token)!.consumptionState).toBe(1);
    const unlock = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM report_unlocks WHERE kundali_id = $1 AND revoked_at IS NULL', [id]);
    expect(unlock.rows[0]!.n).toBe(1);
    expect(await report(u.token, id)).toBe('unlocked');
    const p = await pdf(u.token, id);
    expect(p.statusCode).toBe(200);
    expect(p.headers['content-type']).toBe('application/pdf');
    expect(p.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const hi = await pdf(u.token, id, 'hi');
    expect(hi.statusCode).toBe(200);
  });

  it('keeps the unlock if consumption fails, and reconcile consumes later', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id);
    ctx.play.failNextConsume = true;
    const r = await verify(u.token, id, token);
    expect(r.json()).toEqual({ status: 'unlocked', consumed: false });
    expect(await report(u.token, id)).toBe('unlocked');
    const rec = await ctx.deps.billing.reconcile(0);
    expect(rec.consumed).toBe(1);
    expect(ctx.play.purchases.get(token)!.consumptionState).toBe(1);
  });

  it('is idempotent: repeated taps / retries never double-unlock or double-charge', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id);
    const results = await Promise.all([verify(u.token, id, token), verify(u.token, id, token), verify(u.token, id, token)]);
    for (const r of results) expect((r.json() as { status: string }).status).toBe('unlocked');
    const rows = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM purchases');
    expect(rows.rows[0]!.n).toBe(1);
    const unlocks = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM report_unlocks');
    expect(unlocks.rows[0]!.n).toBe(1);
    expect(ctx.play.purchases.get(token)!.consumptionState).toBe(1);
    // Starting another purchase for the same report is refused before the Play sheet opens.
    const prep = await ctx.app.inject({ method: 'POST', url: '/v1/billing/prepare', headers: bearer(u.token), payload: { kundaliId: id } });
    expect((prep.json() as { access: string }).access).toBe('unlocked');
  });

  it('refunds a second, duplicate purchase of an already unlocked report', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const t1 = ctx.play.createPurchase({ productId: PRODUCT, accountId: u.playAccountId, profileId: id });
    const t2 = ctx.play.createPurchase({ productId: PRODUCT, accountId: u.playAccountId, profileId: id });
    expect((await verify(u.token, id, t1)).json()).toMatchObject({ status: 'unlocked' });
    expect((await verify(u.token, id, t2)).json()).toMatchObject({ status: 'duplicate', consumed: true });
    expect(ctx.play.refundedOrders).toEqual([ctx.play.purchases.get(t2)!.orderId]);
    expect(await report(u.token, id)).toBe('unlocked');
  });

  it('binds the purchase to the signed-in user and the selected report', async () => {
    const a = await login(ctx, 'a@example.com');
    const b = await login(ctx, 'b@example.com');
    const ka = await createKundali(ctx, a.token, 'A');
    const kb = await createKundali(ctx, a.token, 'B');
    const kOther = await createKundali(ctx, b.token, 'Other');
    const token = await buy(a.token, a.playAccountId, ka);
    // Same token replayed for another report of the same user.
    expect((await verify(a.token, kb, token)).statusCode).toBe(409);
    // Another user replaying the token.
    expect((await verify(b.token, kOther, token)).statusCode).toBe(403);
    // Another user's report id.
    expect((await verify(b.token, ka, token)).statusCode).toBe(404);
    // Wrong product / forged token.
    expect((await verify(a.token, ka, token, 'other_product')).statusCode).toBe(400);
    expect((await verify(a.token, ka, 'forged-token-123')).statusCode).toBe(400);
    expect(await report(a.token, kb)).toBe('locked');
    expect((await verify(a.token, ka, token)).json()).toMatchObject({ status: 'unlocked' });
    expect(await report(a.token, kb)).toBe('locked');
  });

  it('handles pending payments: no unlock until Play reports completion (RTDN)', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id, true);
    expect((await verify(u.token, id, token)).json()).toEqual({ status: 'pending', consumed: false });
    expect(await report(u.token, id)).toBe('pending');
    expect((await pdf(u.token, id)).statusCode).toBe(402);
    expect(ctx.play.consumeCalls).toBe(0);
    const prep = await ctx.app.inject({ method: 'POST', url: '/v1/billing/prepare', headers: bearer(u.token), payload: { kundaliId: id } });
    expect((prep.json() as { access: string }).access).toBe('pending');

    ctx.play.completePending(token);
    const n = { packageName: 'app.taarak.kundali', oneTimeProductNotification: { notificationType: 1, purchaseToken: token, sku: PRODUCT } };
    expect((await rtdn('m-1', n)).json()).toEqual({ result: 'synced' });
    expect((await rtdn('m-1', n)).json()).toEqual({ result: 'duplicate' });
    expect(await report(u.token, id)).toBe('unlocked');
    expect(ctx.play.purchases.get(token)!.consumptionState).toBe(1);
  });

  it('pending payment completed while RTDN was missed is picked up by reconcile', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id, true);
    await verify(u.token, id, token);
    ctx.play.completePending(token);
    const r = await ctx.app.inject({ method: 'POST', url: '/internal/jobs/reconcile', headers: { authorization: `Bearer ${PUSH_SECRET}` } });
    expect(r.json()).toMatchObject({ synced: 1 });
    expect(await report(u.token, id)).toBe('unlocked');
  });

  it('cancelled pending payment returns the report to locked', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id, true);
    await verify(u.token, id, token);
    ctx.play.cancelPending(token);
    await rtdn('m-2', { oneTimeProductNotification: { notificationType: 2, purchaseToken: token, sku: PRODUCT } });
    expect(await report(u.token, id)).toBe('locked');
  });

  it('refund (voided purchase RTDN) revokes the unlock; reconcile also catches refunds', async () => {
    const u = await login(ctx, 'a@example.com');
    const k1 = await createKundali(ctx, u.token, 'A');
    const k2 = await createKundali(ctx, u.token, 'B');
    const t1 = await buy(u.token, u.playAccountId, k1);
    const t2 = await buy(u.token, u.playAccountId, k2);
    await verify(u.token, k1, t1);
    await verify(u.token, k2, t2);
    ctx.play.refund(t1);
    const r = await rtdn('m-3', { voidedPurchaseNotification: { purchaseToken: t1, orderId: 'x', productType: 2 } });
    expect(r.json()).toEqual({ result: 'revoked' });
    expect(await report(u.token, k1)).toBe('locked');
    expect((await pdf(u.token, k1)).statusCode).toBe(402);
    // Refund without RTDN delivery.
    ctx.play.refund(t2);
    const rec = await ctx.deps.billing.reconcile(0);
    expect(rec.revoked).toBeGreaterThanOrEqual(1);
    expect(await report(u.token, k2)).toBe('locked');
  });

  it('rejects unauthenticated push requests', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/billing/rtdn', payload: { message: { messageId: 'x', data: 'e30=' } } });
    expect(r.statusCode).toBe(401);
    const j = await ctx.app.inject({ method: 'POST', url: '/internal/jobs/reconcile', headers: { authorization: 'Bearer nope' } });
    expect(j.statusCode).toBe(401);
  });

  it('Play outage during verification is a retryable 503, not a lost purchase', async () => {
    const u = await login(ctx, 'a@example.com');
    const id = await createKundali(ctx, u.token, 'A');
    const token = await buy(u.token, u.playAccountId, id);
    ctx.play.unavailable = true;
    expect((await verify(u.token, id, token)).statusCode).toBe(503);
    ctx.play.unavailable = false;
    expect((await verify(u.token, id, token)).json()).toMatchObject({ status: 'unlocked' });
  });
});

describe('acceptance flow (server side)', () => {
  it('A bought, app killed before verify, reopen restores; new device restores; B stays ₹100; other account denied', async () => {
    const dev1 = await login(ctx, 'tester@example.com');
    const a = await createKundali(ctx, dev1.token, 'Kundali A');
    const b = await createKundali(ctx, dev1.token, 'Kundali B');
    // Payment completes in Play, then the app is closed before it can call /verify.
    const token = await buy(dev1.token, dev1.playAccountId, a);
    expect(await report(dev1.token, a)).toBe('locked');
    // App reopens: queryPurchases() returns the unconsumed purchase and the app re-sends it.
    expect((await verify(dev1.token, a, token)).json()).toMatchObject({ status: 'unlocked' });
    // First download attempt "interrupted": the client simply retries; no charge involved.
    expect((await pdf(dev1.token, a)).statusCode).toBe(200);
    expect((await pdf(dev1.token, a)).statusCode).toBe(200);
    // Reinstall / new device: fresh sign-in, no local state.
    const dev2 = await login(ctx, 'tester@example.com');
    expect(dev2.userId).toBe(dev1.userId);
    const me = await ctx.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(dev2.token) });
    expect((me.json() as { unlockedKundaliIds: string[] }).unlockedKundaliIds).toEqual([a]);
    expect((await pdf(dev2.token, a)).statusCode).toBe(200);
    expect(await report(dev2.token, b)).toBe('locked');
    expect(ctx.play.consumeCalls).toBe(1);
    // Cross-account access denial.
    const intruder = await login(ctx, 'intruder@example.com');
    expect((await pdf(intruder.token, a)).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/kundalis/${a}`, headers: bearer(intruder.token) })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/kundalis/${a}/pdf` })).statusCode).toBe(401);
  });
});
