import { OAuth2Client } from 'google-auth-library';
import type { Db } from '../db/db.js';
import { unauthorized } from '../util/errors.js';
import type { BillingService } from './service.js';

/** Verifies the OIDC bearer token Google attaches to Pub/Sub push and Cloud Scheduler requests. */
export interface PushVerifier {
  verify(authorization: string | undefined): Promise<void>;
}

export function googlePushVerifier(audience: string, serviceAccountEmail: string): PushVerifier {
  const client = new OAuth2Client();
  return {
    async verify(authorization) {
      if (!authorization?.startsWith('Bearer ')) throw unauthorized();
      try {
        const ticket = await client.verifyIdToken({ idToken: authorization.slice(7), audience });
        const p = ticket.getPayload();
        if (!p || p.email !== serviceAccountEmail || p.email_verified !== true) throw new Error('wrong identity');
      } catch {
        throw unauthorized('invalid_push_token');
      }
    },
  };
}

/** Shared-secret verifier for local QA only (the config refuses fake Play in production). */
export function staticPushVerifier(secret: string): PushVerifier {
  return {
    async verify(authorization) {
      if (authorization !== `Bearer ${secret}`) throw unauthorized('invalid_push_token');
    },
  };
}

export interface PubSubPush {
  message?: { data?: string; messageId?: string; message_id?: string };
}

interface DeveloperNotification {
  packageName?: string;
  oneTimeProductNotification?: { notificationType?: number; purchaseToken?: string; sku?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; orderId?: string; productType?: number };
  testNotification?: unknown;
}

/**
 * Real-time developer notifications. Idempotent by Pub/Sub message id.
 * ONE_TIME_PRODUCT_PURCHASED (1): re-verify with Play and unlock (covers pending payments that completed
 * while the app was closed). ONE_TIME_PRODUCT_CANCELED (2): pending payment abandoned.
 * voidedPurchaseNotification: refund or chargeback, so the unlock is revoked.
 */
export async function handleRtdn(db: Db, billing: BillingService, packageName: string, body: PubSubPush): Promise<string> {
  const id = body.message?.messageId ?? body.message?.message_id;
  const data = body.message?.data;
  if (!id || !data) return 'ignored';
  let n: DeveloperNotification;
  try {
    n = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as DeveloperNotification;
  } catch {
    return 'ignored';
  }
  if (n.packageName && n.packageName !== packageName) return 'ignored';
  const kind = n.oneTimeProductNotification ? 'one_time' : n.voidedPurchaseNotification ? 'voided' : n.testNotification ? 'test' : 'other';
  const fresh = await db.query('INSERT INTO play_notifications (message_id, kind) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, kind]);
  if (fresh.rowCount === 0) return 'duplicate';
  try {
    if (n.oneTimeProductNotification?.purchaseToken && n.oneTimeProductNotification.sku) {
      await billing.syncFromPlay(n.oneTimeProductNotification.sku, n.oneTimeProductNotification.purchaseToken);
      return 'synced';
    }
    if (n.voidedPurchaseNotification?.purchaseToken) {
      await billing.revokeByToken(n.voidedPurchaseNotification.purchaseToken, 'voided');
      return 'revoked';
    }
  } catch (e) {
    // Let Pub/Sub redeliver: forget the message id so the retry is processed.
    await db.query('DELETE FROM play_notifications WHERE message_id = $1', [id]);
    throw e;
  }
  return kind;
}
