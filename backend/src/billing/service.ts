import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';
import type { Db, Queryable } from '../db/db.js';
import type { AuthUser } from '../auth/auth.js';
import { Sealer, sha256Hex } from '../util/crypto.js';
import { HttpError, badRequest, notFound } from '../util/errors.js';
import type { PlayApi, PlayProductPurchase } from './play.js';

export type PurchaseOutcome = 'unlocked' | 'pending' | 'canceled' | 'refunded' | 'duplicate';

export interface VerifyResult {
  status: PurchaseOutcome;
  consumed: boolean;
}

export type ReportAccess = 'locked' | 'pending' | 'unlocked';

interface PurchaseRow {
  id: string;
  state: 'pending' | 'purchased' | 'canceled' | 'refunded' | 'duplicate';
  consumed: boolean;
  order_id: string | null;
  user_id: string | null;
  kundali_id: string | null;
  token_enc: string;
  product_id: string;
}

export class BillingService {
  constructor(
    private readonly cfg: Config,
    private readonly db: Db,
    private readonly play: PlayApi,
    private readonly sealer: Sealer,
    private readonly log: FastifyBaseLogger,
  ) {}

  private async assertOwnsKundali(q: Queryable, userId: string, kundaliId: string, lock = false): Promise<void> {
    const r = await q.query(`SELECT id FROM kundalis WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`, [kundaliId, userId]);
    if (r.rowCount === 0) throw notFound('kundali_not_found');
  }

  async access(userId: string, kundaliId: string): Promise<ReportAccess> {
    const r = await this.db.query<{ unlocked: boolean; pending: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM report_unlocks WHERE kundali_id = $1 AND user_id = $2 AND revoked_at IS NULL) AS unlocked,
              EXISTS (SELECT 1 FROM purchases WHERE kundali_id = $1 AND user_id = $2 AND state = 'pending') AS pending`,
      [kundaliId, userId],
    );
    const row = r.rows[0];
    if (row?.unlocked) return 'unlocked';
    if (row?.pending) return 'pending';
    return 'locked';
  }

  /**
   * Called before the Play purchase sheet opens. Refuses to start a second charge for a report
   * that is already unlocked or has a pending payment.
   */
  async prepare(user: AuthUser, kundaliId: string) {
    await this.assertOwnsKundali(this.db, user.id, kundaliId);
    const access = await this.access(user.id, kundaliId);
    return {
      access,
      productId: this.cfg.PLAY_PRODUCT_ID,
      obfuscatedAccountId: user.playAccountId,
      obfuscatedProfileId: kundaliId,
    };
  }

  /** Client-reported purchase. Everything is re-checked against the Play Developer API. */
  async verify(user: AuthUser, input: { kundaliId: string; productId: string; purchaseToken: string }): Promise<VerifyResult> {
    if (input.productId !== this.cfg.PLAY_PRODUCT_ID) throw badRequest('unknown_product');
    await this.assertOwnsKundali(this.db, user.id, input.kundaliId);
    const p = await this.fetchPurchase(input.productId, input.purchaseToken);
    if (!p) throw badRequest('invalid_purchase');
    if (p.obfuscatedExternalAccountId !== user.playAccountId) throw new HttpError(403, 'purchase_account_mismatch');
    if (p.obfuscatedExternalProfileId !== input.kundaliId) throw new HttpError(409, 'purchase_report_mismatch');
    return this.record(input.purchaseToken, input.productId, p, user.id, input.kundaliId);
  }

  private async fetchPurchase(productId: string, token: string): Promise<PlayProductPurchase | null> {
    try {
      return await this.play.getProductPurchase(productId, token);
    } catch {
      throw new HttpError(503, 'play_unavailable');
    }
  }

  /**
   * Persists the purchase and the unlock in one transaction, then consumes it.
   * The unlock is committed before consumption, so a crash in between can only
   * leave an unlocked-but-unconsumed purchase, which reconcile() later consumes.
   */
  async record(token: string, productId: string, p: PlayProductPurchase, userId: string | null, kundaliId: string | null): Promise<VerifyResult> {
    const tokenHash = sha256Hex(token);
    const outcome = await this.db.tx(async (q): Promise<{ status: PurchaseOutcome; purchaseId: string; consumed: boolean; orderId: string | null }> => {
      if (kundaliId) {
        // Serialises concurrent verifications for the same report.
        await q.query('SELECT id FROM kundalis WHERE id = $1 FOR UPDATE', [kundaliId]);
      }
      const existing = (
        await q.query<PurchaseRow>('SELECT * FROM purchases WHERE token_hash = $1 FOR UPDATE', [tokenHash])
      ).rows[0];
      const purchaseId = existing?.id ?? randomUUID();
      const consumed = p.consumptionState === 1 || existing?.consumed === true;
      const orderId = p.orderId ?? existing?.order_id ?? null;

      let state: PurchaseRow['state'];
      if (existing?.state === 'refunded') state = 'refunded';
      else if (p.purchaseState === 2) state = 'pending';
      else if (p.purchaseState === 1) state = existing?.state === 'purchased' || existing?.state === 'duplicate' ? 'refunded' : 'canceled';
      else if (existing?.state === 'purchased' || existing?.state === 'duplicate') state = existing.state;
      else {
        const live = kundaliId
          ? (await q.query<{ purchase_id: string }>('SELECT purchase_id FROM report_unlocks WHERE kundali_id = $1 AND revoked_at IS NULL', [kundaliId])).rows[0]
          : undefined;
        state = live && live.purchase_id !== purchaseId ? 'duplicate' : 'purchased';
      }

      if (!existing) {
        await q.query(
          `INSERT INTO purchases (id, token_hash, token_enc, product_id, order_id, user_id, kundali_id, state, consumed, test_purchase, purchase_time)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            purchaseId, tokenHash, this.sealer.seal(token), productId, orderId, userId, kundaliId, state, consumed,
            p.purchaseType === 0, p.purchaseTimeMillis ? new Date(Number(p.purchaseTimeMillis)) : null,
          ],
        );
      } else {
        await q.query('UPDATE purchases SET state = $2, consumed = $3, order_id = $4, updated_at = now() WHERE id = $1', [
          purchaseId, state, consumed, orderId,
        ]);
      }

      if (state === 'purchased' && userId && kundaliId) {
        await q.query(
          `INSERT INTO report_unlocks (id, user_id, kundali_id, purchase_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (purchase_id) DO NOTHING`,
          [randomUUID(), userId, kundaliId, purchaseId],
        );
      }
      if (state === 'refunded') {
        await q.query(`UPDATE report_unlocks SET revoked_at = now(), revoke_reason = 'refunded' WHERE purchase_id = $1 AND revoked_at IS NULL`, [purchaseId]);
      }
      const status: PurchaseOutcome = state === 'purchased' ? 'unlocked' : state;
      return { status, purchaseId, consumed, orderId };
    });

    let consumed = outcome.consumed;
    if ((outcome.status === 'unlocked' || outcome.status === 'duplicate') && !consumed && userId) {
      consumed = await this.tryConsume(outcome.purchaseId, productId, token);
    }
    if (outcome.status === 'duplicate' && this.cfg.AUTO_REFUND_DUPLICATES && outcome.orderId) {
      await this.refundDuplicate(outcome.purchaseId, outcome.orderId);
    }
    return { status: outcome.status, consumed };
  }

  private async tryConsume(purchaseId: string, productId: string, token: string): Promise<boolean> {
    try {
      await this.play.consume(productId, token);
      await this.db.query('UPDATE purchases SET consumed = true, updated_at = now() WHERE id = $1', [purchaseId]);
      return true;
    } catch {
      this.log.warn({ purchaseId }, 'consume failed; will retry in reconcile');
      return false;
    }
  }

  private async refundDuplicate(purchaseId: string, orderId: string): Promise<void> {
    try {
      await this.play.refundOrder(orderId);
      await this.db.query(
        `UPDATE purchases SET refund_requested_at = now(), state = 'refunded', updated_at = now() WHERE id = $1`,
        [purchaseId],
      );
      this.log.info({ purchaseId }, 'duplicate purchase refunded');
    } catch {
      this.log.error({ purchaseId }, 'duplicate purchase refund failed; needs manual refund');
    }
  }

  /** Refund / chargeback / cancellation reported by Play: revoke the unlock. */
  async revokeByToken(token: string, reason: string): Promise<boolean> {
    return this.db.tx(async (q) => {
      const row = (await q.query<{ id: string }>('SELECT id FROM purchases WHERE token_hash = $1 FOR UPDATE', [sha256Hex(token)])).rows[0];
      if (!row) return false;
      await q.query(`UPDATE purchases SET state = 'refunded', updated_at = now() WHERE id = $1`, [row.id]);
      await q.query('UPDATE report_unlocks SET revoked_at = now(), revoke_reason = $2 WHERE purchase_id = $1 AND revoked_at IS NULL', [row.id, reason]);
      return true;
    });
  }

  /** Handles a purchase learned about from Play (RTDN or reconcile), not from the app. */
  async syncFromPlay(productId: string, token: string): Promise<VerifyResult | null> {
    const p = await this.play.getProductPurchase(productId, token);
    if (!p) return null;
    const known = (await this.db.query<PurchaseRow>('SELECT * FROM purchases WHERE token_hash = $1', [sha256Hex(token)])).rows[0];
    let userId = known?.user_id ?? null;
    let kundaliId = known?.kundali_id ?? null;
    if (!known && p.obfuscatedExternalAccountId && p.obfuscatedExternalProfileId) {
      const r = await this.db.query<{ user_id: string; kundali_id: string }>(
        `SELECT u.id AS user_id, k.id AS kundali_id FROM users u JOIN kundalis k ON k.user_id = u.id
          WHERE u.play_account_id = $1 AND k.id::text = $2`,
        [p.obfuscatedExternalAccountId, p.obfuscatedExternalProfileId],
      );
      userId = r.rows[0]?.user_id ?? null;
      kundaliId = r.rows[0]?.kundali_id ?? null;
    }
    return this.record(token, productId, p, userId, kundaliId);
  }

  /** Periodic job: refunds since `sinceMs`, unconsumed purchases, and pending purchases that changed. */
  async reconcile(sinceMs: number): Promise<{ revoked: number; consumed: number; synced: number }> {
    let revoked = 0;
    for (const v of await this.play.listVoided(sinceMs)) {
      if (await this.revokeByToken(v.purchaseToken, 'voided')) revoked++;
    }
    let consumed = 0;
    const unconsumed = await this.db.query<PurchaseRow>(
      `SELECT * FROM purchases WHERE consumed = false AND state IN ('purchased', 'duplicate') AND user_id IS NOT NULL LIMIT 500`,
    );
    for (const row of unconsumed.rows) {
      if (await this.tryConsume(row.id, row.product_id, this.sealer.open(row.token_enc))) consumed++;
    }
    let synced = 0;
    const pending = await this.db.query<PurchaseRow>(`SELECT * FROM purchases WHERE state = 'pending' LIMIT 500`);
    for (const row of pending.rows) {
      const r = await this.syncFromPlay(row.product_id, this.sealer.open(row.token_enc));
      if (r && r.status !== 'pending') synced++;
    }
    return { revoked, consumed, synced };
  }

  async unlockedKundaliIds(userId: string): Promise<string[]> {
    const r = await this.db.query<{ kundali_id: string }>(
      'SELECT kundali_id FROM report_unlocks WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
    return r.rows.map((x) => x.kundali_id);
  }
}
