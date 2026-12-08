import { randomUUID } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';

/** Subset of Play Developer API purchases.products resource. */
export interface PlayProductPurchase {
  purchaseState: 0 | 1 | 2; // 0 purchased, 1 canceled, 2 pending
  consumptionState: 0 | 1; // 0 not consumed, 1 consumed
  acknowledgementState: 0 | 1;
  orderId?: string;
  purchaseTimeMillis?: string;
  obfuscatedExternalAccountId?: string;
  obfuscatedExternalProfileId?: string;
  purchaseType?: number; // 0 = test (license tester)
  productId?: string;
}

export interface VoidedPurchase {
  purchaseToken: string;
  orderId?: string;
  voidedTimeMillis?: string;
}

export interface PlayApi {
  /** Returns null when Play does not recognise the token for this product. */
  getProductPurchase(productId: string, token: string): Promise<PlayProductPurchase | null>;
  consume(productId: string, token: string): Promise<void>;
  refundOrder(orderId: string): Promise<void>;
  listVoided(startTimeMillis: number): Promise<VoidedPurchase[]>;
}

const BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export class GooglePlayApi implements PlayApi {
  private readonly auth: GoogleAuth;

  /**
   * Credentials, in order: a parsed service-account key, a key file path, or the platform's attached
   * service account (Application Default Credentials).
   */
  constructor(
    private readonly packageName: string,
    keyFile?: string,
    credentials?: { client_email: string; private_key: string },
  ) {
    this.auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
      ...(credentials ? { credentials } : keyFile ? { keyFile } : {}),
    });
  }

  private url(path: string): string {
    return `${BASE}/${encodeURIComponent(this.packageName)}/${path}`;
  }

  private async call<T>(method: 'GET' | 'POST', url: string): Promise<{ status: number; data: T | null }> {
    const client = await this.auth.getClient();
    try {
      const res = await client.request<T>({ url, method, retry: true });
      return { status: res.status, data: res.data };
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status ?? 0;
      // Never rethrow the raw error: its message and config contain the purchase token in the URL.
      return { status, data: null };
    }
  }

  async getProductPurchase(productId: string, token: string): Promise<PlayProductPurchase | null> {
    const r = await this.call<PlayProductPurchase>(
      'GET',
      this.url(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`),
    );
    if (r.status === 200 && r.data) return r.data;
    if (r.status === 400 || r.status === 404 || r.status === 410) return null;
    throw new Error(`play_api_unavailable status=${r.status}`);
  }

  async consume(productId: string, token: string): Promise<void> {
    const r = await this.call<unknown>(
      'POST',
      this.url(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:consume`),
    );
    if (r.status !== 200 && r.status !== 204) throw new Error(`play_consume_failed status=${r.status}`);
  }

  async refundOrder(orderId: string): Promise<void> {
    const r = await this.call<unknown>('POST', this.url(`orders/${encodeURIComponent(orderId)}:refund?revoke=true`));
    if (r.status !== 200 && r.status !== 204) throw new Error(`play_refund_failed status=${r.status}`);
  }

  async listVoided(startTimeMillis: number): Promise<VoidedPurchase[]> {
    const out: VoidedPurchase[] = [];
    let pageToken: string | undefined;
    do {
      const qs = new URLSearchParams({ startTime: String(startTimeMillis), type: '0', maxResults: '1000' });
      if (pageToken) qs.set('token', pageToken);
      const r = await this.call<{ voidedPurchases?: VoidedPurchase[]; tokenPagination?: { nextPageToken?: string } }>(
        'GET',
        this.url(`purchases/voidedpurchases?${qs.toString()}`),
      );
      if (r.status !== 200 || !r.data) throw new Error(`play_voided_failed status=${r.status}`);
      out.push(...(r.data.voidedPurchases ?? []));
      pageToken = r.data.tokenPagination?.nextPageToken;
    } while (pageToken);
    return out;
  }
}

/**
 * In-memory stand-in for Google Play used by automated tests and local QA builds.
 * The config loader refuses PLAY_MODE=fake in production.
 */
export class FakePlayApi implements PlayApi {
  readonly purchases = new Map<string, PlayProductPurchase & { productId: string }>();
  readonly voided: VoidedPurchase[] = [];
  readonly refundedOrders: string[] = [];
  consumeCalls = 0;
  failNextConsume = false;
  unavailable = false;

  /** Simulates the Play purchase sheet completing. */
  createPurchase(opts: { productId: string; accountId: string; profileId: string; pending?: boolean }): string {
    const token = `fake.${randomUUID()}`;
    this.purchases.set(token, {
      productId: opts.productId,
      purchaseState: opts.pending ? 2 : 0,
      consumptionState: 0,
      acknowledgementState: 0,
      orderId: `GPA.0000-${Math.floor(Math.random() * 1e8)}`,
      purchaseTimeMillis: String(Date.now()),
      obfuscatedExternalAccountId: opts.accountId,
      obfuscatedExternalProfileId: opts.profileId,
      purchaseType: 0,
    });
    return token;
  }

  completePending(token: string): void {
    const p = this.mustGet(token);
    p.purchaseState = 0;
  }

  cancelPending(token: string): void {
    const p = this.mustGet(token);
    p.purchaseState = 1;
  }

  refund(token: string): void {
    const p = this.mustGet(token);
    p.purchaseState = 1;
    this.voided.push({ purchaseToken: token, orderId: p.orderId, voidedTimeMillis: String(Date.now()) });
  }

  private mustGet(token: string): PlayProductPurchase {
    const p = this.purchases.get(token);
    if (!p) throw new Error('unknown fake token');
    return p;
  }

  async getProductPurchase(productId: string, token: string): Promise<PlayProductPurchase | null> {
    if (this.unavailable) throw new Error('play_api_unavailable status=503');
    const p = this.purchases.get(token);
    if (!p || p.productId !== productId) return null;
    return { ...p };
  }

  async consume(productId: string, token: string): Promise<void> {
    this.consumeCalls++;
    if (this.failNextConsume) {
      this.failNextConsume = false;
      throw new Error('play_consume_failed status=503');
    }
    const p = this.purchases.get(token);
    if (!p || p.productId !== productId || p.purchaseState !== 0) throw new Error('play_consume_failed status=400');
    p.consumptionState = 1;
    p.acknowledgementState = 1;
  }

  async refundOrder(orderId: string): Promise<void> {
    this.refundedOrders.push(orderId);
    for (const [token, p] of this.purchases) if (p.orderId === orderId) this.refund(token);
  }

  async listVoided(startTimeMillis: number): Promise<VoidedPurchase[]> {
    return this.voided.filter((v) => Number(v.voidedTimeMillis ?? 0) >= startTimeMillis);
  }
}
