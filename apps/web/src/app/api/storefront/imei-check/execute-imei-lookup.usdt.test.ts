import { getImeiTierPriceUsdt, IMEI_SERVICE_TIERS } from '@baci/shared/imei';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeImeiLookup } from './execute-imei-lookup';

type FulfillmentModule = typeof import('@/lib/imei-lookup-fulfillment');

const mocks = vi.hoisted(() => ({
  balance: vi.fn(),
  debit: vi.fn(),
  petrock: vi.fn(),
  recover: vi.fn(),
}));

vi.mock('@/lib/imei-lookup-fulfillment', async (importOriginal) => ({
  ...(await importOriginal<FulfillmentModule>()),
  readCustomerWalletBalance: mocks.balance,
  redeemImeiWalletPayment: mocks.debit,
}));
vi.mock('./petrock-submission-flow', () => ({
  submitPetrockLookup: mocks.petrock,
}));
vi.mock('./recover-imei-lookup-failure', () => ({
  recoverImeiLookupFailure: mocks.recover,
}));

function buildInput(
  overrides: Partial<Parameters<typeof executeImeiLookup>[0]> = {}
) {
  return {
    customer: { id: 'customer-1' },
    deviceCategory: 'smartphone' as const,
    encryptionKey: 'key',
    binding: {
      provider: 'sickw' as const,
      serviceId: '61',
      costUsd: 0.1,
    },
    provider: {
      submit: vi.fn().mockResolvedValue({
        kind: 'complete' as const,
        body: {
          data: { device: 'iPhone 15 Pro' },
          status: 'complete',
          success: true,
          tier: { checksIncluded: ['device'], name: 'Full Report' },
        },
        status: 200,
        rawResponseText: 'ok',
        providerStatus: 'success',
      }),
    },
    serviceTier: IMEI_SERVICE_TIERS.full,
    supabase: {},
    supabaseAdmin: {
      cache: vi
        .fn()
        .mockResolvedValue({ data: { id: 'lookup-1' }, error: null }),
      deletePending: vi
        .fn()
        .mockResolvedValue({ data: { id: 'lookup-1' }, error: null }),
      insertPending: vi
        .fn()
        .mockResolvedValue({ data: { id: 'lookup-1' }, error: null }),
      readReplay: vi.fn(),
    },
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
    imeiHash: 'a'.repeat(64),
    merchantId: 'merchant-1',
    normalizedImei: '354442067957452',
    paymentCurrency: 'USDT' as const,
    replayContext: {
      customerId: 'customer-1',
      merchantId: 'merchant-1',
      imeiHash: 'a'.repeat(64),
      tier: 'full' as const,
      deviceCategory: 'smartphone' as const,
    },
    request: { nextUrl: { origin: 'https://ogabassey.com' } },
    requestedTier: 'full' as const,
    ...overrides,
  };
}

describe('executeImeiLookup with USDT wallet payment', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.balance.mockResolvedValue(10);
    mocks.debit.mockResolvedValue(undefined);
    mocks.recover.mockResolvedValue(Response.json({}, { status: 500 }));
  });

  it('inserts payment_currency=USDT with pinned amount_usdt and debits USDT', async () => {
    const args = buildInput();
    const expectedUsdt = getImeiTierPriceUsdt(IMEI_SERVICE_TIERS.full.price);

    const response = await executeImeiLookup(
      args as unknown as Parameters<typeof executeImeiLookup>[0]
    );

    expect(response.status).toBe(200);
    expect(args.supabaseAdmin.insertPending).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_ngn: IMEI_SERVICE_TIERS.full.price,
        amount_usdt: expectedUsdt,
        payment_currency: 'USDT',
      })
    );
    expect(mocks.balance).toHaveBeenCalledWith(
      expect.objectContaining({
        currency: 'USDT',
        customerId: 'customer-1',
        merchantId: 'merchant-1',
      })
    );
    expect(mocks.debit).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: expectedUsdt,
        lookupId: 'lookup-1',
      })
    );
  });

  it('returns 402 WALLET_INSUFFICIENT with currency=USDT and USDT balance/required', async () => {
    const args = buildInput();
    const expectedUsdt = getImeiTierPriceUsdt(IMEI_SERVICE_TIERS.full.price);
    mocks.balance.mockResolvedValue(0.25);
    mocks.debit.mockRejectedValue({
      code: 'P0001',
      message: 'insufficient_wallet_balance',
    });

    const response = await executeImeiLookup(
      args as unknown as Parameters<typeof executeImeiLookup>[0]
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(402);
    expect(body).toMatchObject({
      balance: 0.25,
      code: 'WALLET_INSUFFICIENT',
      currency: 'USDT',
      required: expectedUsdt,
    });
    expect(args.supabaseAdmin.deletePending).toHaveBeenCalledWith('lookup-1');
  });
});
