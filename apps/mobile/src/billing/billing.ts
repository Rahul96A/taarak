import type { PurchaseInfo } from '../../specs/NativeTaarakBilling';
import { api, ApiError } from '../api/client';
import type { PrepareResult } from '../api/types';
import { appConfig, NativeBilling } from '../platform/native';

export type PurchaseCode = 'ok' | 'canceled' | 'already_owned' | 'unavailable' | 'error';

export interface BillingProvider {
  readonly mode: 'play' | 'fake';
  /** Localised price string exactly as returned by Google Play (e.g. "₹100.00"). */
  getPrice(productId: string): Promise<string | null>;
  purchase(prep: PrepareResult): Promise<{ code: PurchaseCode; purchases: PurchaseInfo[] }>;
  owned(): Promise<PurchaseInfo[]>;
  consume(purchaseToken: string, productId: string): Promise<void>;
}

class PlayBilling implements BillingProvider {
  readonly mode = 'play' as const;
  async getPrice(productId: string): Promise<string | null> {
    try {
      return (await NativeBilling.getProduct(productId)).formattedPrice || null;
    } catch {
      return null;
    }
  }
  async purchase(prep: PrepareResult) {
    const r = await NativeBilling.purchase(prep.productId, prep.obfuscatedAccountId, prep.obfuscatedProfileId);
    return { code: r.code as PurchaseCode, purchases: r.purchases };
  }
  owned(): Promise<PurchaseInfo[]> {
    return NativeBilling.queryPurchases();
  }
  async consume(purchaseToken: string): Promise<void> {
    await NativeBilling.consume(purchaseToken).catch(() => false);
  }
}

export type FakeChoice = 'pay' | 'pending' | 'cancel';
type FakePrompt = (price: string) => Promise<FakeChoice>;
let fakePrompt: FakePrompt | null = null;
export function registerFakePrompt(p: FakePrompt | null): void {
  fakePrompt = p;
}

/** Local QA stand-in for the Play purchase sheet, backed by the server's fake Play API. */
class FakeBilling implements BillingProvider {
  readonly mode = 'fake' as const;
  async getPrice(): Promise<string | null> {
    return '₹100.00';
  }
  async purchase(prep: PrepareResult) {
    const choice = fakePrompt ? await fakePrompt('₹100.00') : 'cancel';
    if (choice === 'cancel') return { code: 'canceled' as const, purchases: [] };
    const { purchaseToken } = await api.devPlayPurchase({
      productId: prep.productId,
      obfuscatedAccountId: prep.obfuscatedAccountId,
      obfuscatedProfileId: prep.obfuscatedProfileId,
      pending: choice === 'pending',
    });
    return {
      code: 'ok' as const,
      purchases: [{
        productId: prep.productId, purchaseToken, state: choice === 'pending' ? 'pending' : 'purchased',
        obfuscatedAccountId: prep.obfuscatedAccountId, obfuscatedProfileId: prep.obfuscatedProfileId, orderId: '', acknowledged: false,
      }],
    };
  }
  async owned(): Promise<PurchaseInfo[]> {
    const r = await api.devPlayOwned();
    return r.items.map((i) => ({
      productId: i.productId, purchaseToken: i.purchaseToken, state: i.pending ? 'pending' : 'purchased',
      obfuscatedAccountId: '', obfuscatedProfileId: i.obfuscatedProfileId, orderId: '', acknowledged: false,
    }));
  }
  async consume(purchaseToken: string, productId: string): Promise<void> {
    await api.devPlayConsume(purchaseToken, productId).catch(() => undefined);
  }
}

let provider: BillingProvider | null = null;
export function billing(): BillingProvider {
  if (!provider) provider = appConfig().billingMode === 'fake' ? new FakeBilling() : new PlayBilling();
  return provider;
}

export type BuyOutcome = 'unlocked' | 'pending' | 'canceled' | 'refunded' | 'error' | 'unavailable';

/** Sends one Play purchase to the backend for verification; consumes only after the unlock is saved. */
async function verifyAndConsume(p: PurchaseInfo): Promise<BuyOutcome | null> {
  if (!p.obfuscatedProfileId) return null;
  try {
    const r = await api.verify(p.obfuscatedProfileId, p.productId, p.purchaseToken);
    if ((r.status === 'unlocked' || r.status === 'duplicate') && !r.consumed) {
      await billing().consume(p.purchaseToken, p.productId);
    }
    if (r.status === 'duplicate') return 'unlocked';
    return r.status === 'canceled' ? 'canceled' : r.status;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404 || e.status === 409 || e.status === 400)) return null;
    return 'error';
  }
}

const inFlight = new Map<string, Promise<BuyOutcome>>();

/**
 * Buys the PDF for one Kundali. Concurrent calls for the same report share one flow, and the
 * server refuses to start a purchase for a report that is already unlocked or pending.
 */
export function buyReport(kundaliId: string): Promise<BuyOutcome> {
  const existing = inFlight.get(kundaliId);
  if (existing) return existing;
  const run = (async (): Promise<BuyOutcome> => {
    const prep = await api.prepare(kundaliId);
    if (prep.access === 'unlocked') return 'unlocked';
    if (prep.access === 'pending') return 'pending';
    const r = await billing().purchase(prep);
    if (r.code === 'canceled') return 'canceled';
    if (r.code === 'unavailable') return 'unavailable';
    if (r.code === 'already_owned') {
      const recovered = await recoverPurchases();
      return recovered.get(kundaliId) ?? 'pending';
    }
    if (r.code !== 'ok') return 'error';
    let outcome: BuyOutcome = 'error';
    for (const p of r.purchases) {
      if (p.obfuscatedProfileId === kundaliId || r.purchases.length === 1) {
        outcome = (await verifyAndConsume({ ...p, obfuscatedProfileId: p.obfuscatedProfileId || kundaliId })) ?? 'error';
      }
    }
    return outcome;
  })().finally(() => inFlight.delete(kundaliId));
  inFlight.set(kundaliId, run);
  return run;
}

/**
 * Re-sends every unconsumed Play purchase to the backend. Covers: app closed right after paying,
 * network loss during verification, pending payments that completed, and reinstalls.
 */
export async function recoverPurchases(): Promise<Map<string, BuyOutcome>> {
  const out = new Map<string, BuyOutcome>();
  let owned: PurchaseInfo[] = [];
  try {
    owned = await billing().owned();
  } catch {
    return out;
  }
  for (const p of owned) {
    const r = await verifyAndConsume(p);
    if (r && p.obfuscatedProfileId) out.set(p.obfuscatedProfileId, r);
  }
  return out;
}
