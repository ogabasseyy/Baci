import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startImeiWalletPayment } from './start-imei-wallet-payment';

vi.mock('server-only', () => ({}));

const LOOKUP = '11111111-1111-4111-8111-111111111111';
const OP = '5b0f2a40-1c1d-4e6b-9a51-2f3c4d5e6f70';
const runtime = {
  merchantId: 'merchant-1',
  businessId: 'business-1',
  configuration: {
    integrationId: '22222222-2222-4222-8222-222222222222',
    environment: 'staging',
  },
} as never;
const identity = {
  merchantId: 'merchant-1',
  customerId: 'customer-1',
  userId: 'user-1',
};

function deps(overrides: Record<string, unknown> = {}) {
  return {
    readRuntime: vi.fn(() => runtime),
    resolveIdentity: vi.fn(async () => identity),
    issue: vi.fn(async () => ({
      status: 'issued' as const,
      operationId: OP,
      amountKobo: 50000,
      expiresAt: '2026-11-12T17:00:00Z',
    })),
    findForPurchase: vi.fn(async () => ({
      operationId: OP,
      state: 'issued' as const,
    })),
    wasAttempted: vi.fn(async () => true),
    ...overrides,
  };
}
function input(overrides: Record<string, unknown> = {}) {
  return {
    binding: { provider: 'sickw' },
    serviceTier: { price: 500 },
    customer: { id: 'customer-1' },
    merchantId: 'merchant-1',
    idempotencyKey: '33333333-3333-4333-8333-333333333333',
    imeiHash: 'a'.repeat(64),
    deviceCategory: 'smartphone',
    requestedTier: 'simLock',
    replayContext: {
      customerId: 'customer-1',
      imeiHash: 'a'.repeat(64),
      merchantId: 'merchant-1',
      tier: 'simLock',
    },
    supabase: {},
    user: { id: 'user-1' },
    supabaseAdmin: {
      insertPending: vi.fn(async () => ({ data: { id: LOOKUP }, error: null })),
    },
    ...overrides,
  } as never;
}

beforeEach(() => vi.clearAllMocks());

describe('startImeiWalletPayment: which providers are offered', () => {
  it('issues the same exact-price payment for a Petrock (asynchronous) check', async () => {
    const d = deps();
    const insertPending = vi.fn(async () => ({
      data: { id: LOOKUP },
      error: null,
    }));
    const response = await startImeiWalletPayment(
      input({
        binding: { provider: 'petrock' },
        supabaseAdmin: { insertPending },
      }),
      d
    );
    // The priced provider is recorded, so delivery runs exactly it.
    expect(insertPending).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'petrock', status: 'pending' })
    );
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({
      status: 'payment_required',
      lookupId: LOOKUP,
      amountKobo: 50000,
    });
    expect(d.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        request: {
          purpose: 'imei_check',
          purchaseRef: LOOKUP,
          amountKobo: 50000,
        },
      })
    );
  });

  it('is unavailable for a provider wallet pay does not deliver', async () => {
    const response = await startImeiWalletPayment(
      input({
        binding: { provider: 'other' },
        supabaseAdmin: {
          insertPending: vi.fn(),
          readReplay: vi.fn(async () => ({ data: null, error: null })),
        },
      }),
      deps()
    );
    await expect(response.json()).resolves.toMatchObject({
      code: 'PIGGYVEST_PAY_UNAVAILABLE_FOR_TIER',
    });
  });

  describe('bugfix: a check moved to an undeliverable provider trapped an earlier attempt on the same key', () => {
    // Walk 2026-11-15: the per-check refusal came before the replay lookup,
    // so a key whose attempt already exists could never be answered, and the
    // app had to keep it forever ("Can't check this payment right now").
    it('answers an earlier finished attempt with its saved result, not the refusal', async () => {
      const response = await startImeiWalletPayment(
        input({
          binding: { provider: 'other' },
          replayContext: {
            customerId: 'customer-1',
            deviceCategory: 'smartphone',
            imeiHash: 'a'.repeat(64),
            merchantId: 'merchant-1',
            tier: 'simLock',
          },
          supabaseAdmin: {
            insertPending: vi.fn(),
            readReplay: vi.fn(async () => ({
              data: {
                id: LOOKUP,
                customer_id: 'customer-1',
                merchant_id: 'merchant-1',
                tier: 'simLock',
                imei_hash: 'a'.repeat(64),
                device_category: 'smartphone',
                status: 'completed',
                cached_response: { status: 'completed', tier: 'simLock' },
                cached_status: 200,
              },
              error: null,
            })),
          },
        }),
        deps()
      );
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        status: 'completed',
        lookupId: LOOKUP,
      });
    });

    it('refuses only when nothing exists for the key, so the app may drop it', async () => {
      const insertPending = vi.fn();
      const response = await startImeiWalletPayment(
        input({
          binding: { provider: 'other' },
          supabaseAdmin: {
            insertPending,
            readReplay: vi.fn(async () => ({ data: null, error: null })),
          },
        }),
        deps()
      );
      expect(response.status).toBe(409);
      expect(insertPending).not.toHaveBeenCalled();
    });
  });
});
