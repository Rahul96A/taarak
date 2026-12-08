const mockNative = {
  billingMode: 'play',
  getProduct: jest.fn(),
  purchase: jest.fn(),
  queryPurchases: jest.fn(),
  consume: jest.fn(),
};

jest.mock('../src/platform/native', () => ({
  appConfig: () => ({ billingMode: mockNative.billingMode }),
  NativeBilling: {
    getProduct: (...a: unknown[]) => mockNative.getProduct(...a),
    purchase: (...a: unknown[]) => mockNative.purchase(...a),
    queryPurchases: (...a: unknown[]) => mockNative.queryPurchases(...a),
    consume: (...a: unknown[]) => mockNative.consume(...a),
  },
}));

class MockApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}
const mockApi = { prepare: jest.fn(), verify: jest.fn() };
jest.mock('../src/api/client', () => ({ api: mockApi, ApiError: MockApiError }));

// Required after the mocks are defined (jest.mock factories run lazily on first require).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buyReport, recoverPurchases } = require('../src/billing/billing') as typeof import('../src/billing/billing');

const K = '11111111-1111-4111-8111-111111111111';
const prep = { access: 'locked', productId: 'kundali_pdf_export', obfuscatedAccountId: 'acc', obfuscatedProfileId: K };
const purchase = (over: Record<string, unknown> = {}) => ({
  productId: 'kundali_pdf_export', purchaseToken: 'tok-1', state: 'purchased', obfuscatedAccountId: 'acc',
  obfuscatedProfileId: K, orderId: 'GPA.1', acknowledged: false, ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockNative.consume.mockResolvedValue(true);
});

describe('buyReport', () => {
  it('verifies with the server, then consumes only when the server did not', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'ok', purchases: [purchase()], debugMessage: '' });
    mockApi.verify.mockResolvedValue({ status: 'unlocked', consumed: false });
    await expect(buyReport(K)).resolves.toBe('unlocked');
    expect(mockNative.purchase).toHaveBeenCalledWith('kundali_pdf_export', 'acc', K);
    expect(mockApi.verify).toHaveBeenCalledWith(K, 'kundali_pdf_export', 'tok-1');
    expect(mockNative.consume).toHaveBeenCalledWith('tok-1');
    expect(mockApi.verify.mock.invocationCallOrder[0]).toBeLessThan(mockNative.consume.mock.invocationCallOrder[0]!);
  });

  it('does not consume again when the server already consumed', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'ok', purchases: [purchase()], debugMessage: '' });
    mockApi.verify.mockResolvedValue({ status: 'unlocked', consumed: true });
    await expect(buyReport(K)).resolves.toBe('unlocked');
    expect(mockNative.consume).not.toHaveBeenCalled();
  });

  it('shares one purchase flow between repeated taps', async () => {
    let release!: (v: unknown) => void;
    mockApi.prepare.mockReturnValue(new Promise((r) => (release = r)));
    mockNative.purchase.mockResolvedValue({ code: 'ok', purchases: [purchase()], debugMessage: '' });
    mockApi.verify.mockResolvedValue({ status: 'unlocked', consumed: true });
    const a = buyReport(K);
    const b = buyReport(K);
    expect(a).toBe(b);
    release(prep);
    await Promise.all([a, b]);
    expect(mockNative.purchase).toHaveBeenCalledTimes(1);
  });

  it('never opens the Play sheet for a report that is already unlocked or pending', async () => {
    mockApi.prepare.mockResolvedValueOnce({ ...prep, access: 'unlocked' }).mockResolvedValueOnce({ ...prep, access: 'pending' });
    await expect(buyReport(K)).resolves.toBe('unlocked');
    await expect(buyReport(K)).resolves.toBe('pending');
    expect(mockNative.purchase).not.toHaveBeenCalled();
  });

  it('leaves a pending payment unconsumed', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'ok', purchases: [purchase({ state: 'pending' })], debugMessage: '' });
    mockApi.verify.mockResolvedValue({ status: 'pending', consumed: false });
    await expect(buyReport(K)).resolves.toBe('pending');
    expect(mockNative.consume).not.toHaveBeenCalled();
  });

  it('reports cancel without calling the server', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'canceled', purchases: [], debugMessage: '' });
    await expect(buyReport(K)).resolves.toBe('canceled');
    expect(mockApi.verify).not.toHaveBeenCalled();
  });

  it('keeps the purchase unconsumed when verification fails, so it can be retried', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'ok', purchases: [purchase()], debugMessage: '' });
    mockApi.verify.mockRejectedValue(new MockApiError(503, 'play_unavailable'));
    await expect(buyReport(K)).resolves.toBe('error');
    expect(mockNative.consume).not.toHaveBeenCalled();
  });

  it('recovers an already-owned purchase instead of charging again', async () => {
    mockApi.prepare.mockResolvedValue(prep);
    mockNative.purchase.mockResolvedValue({ code: 'already_owned', purchases: [], debugMessage: '' });
    mockNative.queryPurchases.mockResolvedValue([purchase()]);
    mockApi.verify.mockResolvedValue({ status: 'unlocked', consumed: false });
    await expect(buyReport(K)).resolves.toBe('unlocked');
    expect(mockNative.purchase).toHaveBeenCalledTimes(1);
    expect(mockNative.consume).toHaveBeenCalledWith('tok-1');
  });
});

describe('recoverPurchases', () => {
  it('re-sends purchases left over from a closed app and skips ones the server rejects', async () => {
    const other = '22222222-2222-4222-8222-222222222222';
    mockNative.queryPurchases.mockResolvedValue([purchase(), purchase({ purchaseToken: 'tok-2', obfuscatedProfileId: other })]);
    mockApi.verify.mockImplementation(async (id: string) => {
      if (id === other) throw new MockApiError(403, 'purchase_account_mismatch');
      return { status: 'unlocked', consumed: false };
    });
    const out = await recoverPurchases();
    expect(out.get(K)).toBe('unlocked');
    expect(out.has(other)).toBe(false);
    expect(mockNative.consume).toHaveBeenCalledTimes(1);
  });
});
