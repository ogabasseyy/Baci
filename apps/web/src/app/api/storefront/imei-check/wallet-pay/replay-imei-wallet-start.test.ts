import { beforeEach, describe, expect, it, vi } from 'vitest';
import { replayImeiWalletStart } from './replay-imei-wallet-start';

vi.mock('server-only', () => ({}));

const LOOKUP = '11111111-1111-4111-8111-111111111111';
const OP = '5b0f2a40-1c1d-4e6b-9a51-2f3c4d5e6f70';
const row = {
  id: LOOKUP,
  status: 'pending',
  customer_id: 'customer-1',
  merchant_id: 'merchant-1',
  imei_hash: 'a'.repeat(64),
  tier: 'simLock',
  device_category: 'smartphone',
  amount_ngn: 400,
  cached_response: null,
  cached_status: null,
  provider: 'sickw',
};

function input(found: Record<string, unknown> | null, provider = 'sickw') {
  return {
    binding: { provider },
    customerId: 'customer-1',
    deviceCategory: 'smartphone' as const,
    idempotencyKey: '33333333-3333-4333-8333-333333333333',
    imeiHash: 'a'.repeat(64),
    replayContext: {
      customerId: 'customer-1',
      imeiHash: 'a'.repeat(64),
      merchantId: 'merchant-1',
      tier: 'simLock',
      deviceCategory: 'smartphone',
    } as never,
    requestedTier: 'simLock' as const,
    supabaseAdmin: {
      readReplay: vi.fn(async () => ({ data: found, error: null })),
    } as never,
  };
}

const purchaseFor = vi.fn((purchaseRef: string) => ({ purchaseRef }) as never);

function deps(
  owned: { operationId: string; state: string } | null,
  attempted = true
) {
  return {
    findForPurchase: vi.fn(async () => owned as never),
    wasAttempted: vi.fn(async () => attempted),
  };
}

async function code(result: unknown) {
  expect(result).toBeInstanceOf(Response);
  return ((await (result as Response).json()) as { code?: string }).code;
}

beforeEach(() => vi.clearAllMocks());

describe('replayImeiWalletStart', () => {
  it('answers a conflict when the key has no lookup', async () => {
    const result = await replayImeiWalletStart(
      input(null),
      purchaseFor,
      deps(null)
    );
    expect((result as Response).status).toBe(409);
    await expect(code(result)).resolves.toBe('IDEMPOTENCY_CONFLICT');
  });

  it('re-asks for an issued payment at the price recorded on the lookup', async () => {
    const d = deps({ operationId: OP, state: 'issued' });
    const result = await replayImeiWalletStart(input(row), purchaseFor, d);
    expect(result).toEqual({ amount: 400, lookupId: LOOKUP });
    expect(purchaseFor).toHaveBeenCalledWith(LOOKUP);
  });

  it('re-issues an expired attempt this wallet flow made', async () => {
    const result = await replayImeiWalletStart(
      input(row),
      purchaseFor,
      deps(null)
    );
    expect(result).toEqual({ amount: 400, lookupId: LOOKUP });
  });

  it('never pays a lookup with no wallet attempt (it answers in flight)', async () => {
    const result = await replayImeiWalletStart(
      input(row),
      purchaseFor,
      deps(null, false)
    );
    await expect(code(result)).resolves.toBe('IDEMPOTENT_REQUEST_IN_FLIGHT');
  });

  it.each([
    ['confirmed', 'payment_pending'],
    ['needs_review', 'payment_review'],
  ])('hands a %s payment back instead of a second one', async (state, status) => {
    const result = await replayImeiWalletStart(
      input(row),
      purchaseFor,
      deps({ operationId: OP, state })
    );
    expect((result as Response).status).toBe(202);
    await expect((result as Response).json()).resolves.toEqual({
      status,
      lookupId: LOOKUP,
      operationId: OP,
      amountKobo: 40000,
    });
  });

  describe('provider routing moved since the lookup was priced', () => {
    it('refuses to re-issue an expired attempt', async () => {
      const result = await replayImeiWalletStart(
        input(row, 'petrock'),
        purchaseFor,
        deps(null)
      );
      await expect(code(result)).resolves.toBe('PAYMENT_NOT_COMPLETED');
    });

    it('refuses to hand back a payment that is only issued', async () => {
      const result = await replayImeiWalletStart(
        input({ ...row, provider: 'petrock' }),
        purchaseFor,
        deps({ operationId: OP, state: 'issued' })
      );
      await expect(code(result)).resolves.toBe('PAYMENT_NOT_COMPLETED');
    });

    it('reads a lookup with no provider recorded as Sickw', async () => {
      const result = await replayImeiWalletStart(
        input({ ...row, provider: null }, 'petrock'),
        purchaseFor,
        deps(null)
      );
      await expect(code(result)).resolves.toBe('PAYMENT_NOT_COMPLETED');
    });

    it.each([
      'reserved',
      'dispatched',
    ])('still hands back a %s payment (money is moving)', async (state) => {
      const result = await replayImeiWalletStart(
        input(row, 'petrock'),
        purchaseFor,
        deps({ operationId: OP, state })
      );
      expect(result).toEqual({ amount: 400, lookupId: LOOKUP });
    });

    it('still hands back a confirmed payment', async () => {
      const result = await replayImeiWalletStart(
        input(row, 'petrock'),
        purchaseFor,
        deps({ operationId: OP, state: 'confirmed' })
      );
      expect((result as Response).status).toBe(202);
    });
  });
});
