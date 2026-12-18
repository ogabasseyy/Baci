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

describe('startImeiWalletPayment: replays', () => {
  describe('replay of the same Idempotency-Key', () => {
    const existing = {
      id: LOOKUP,
      status: 'pending',
      customer_id: 'customer-1',
      merchant_id: 'merchant-1',
      imei_hash: 'a'.repeat(64),
      tier: 'simLock',
      device_category: 'smartphone',
      amount_ngn: 500,
      cached_response: null,
      cached_status: null,
    };
    function replayInput(row: Record<string, unknown>) {
      return input({
        supabaseAdmin: {
          insertPending: vi.fn(async () => ({
            data: null,
            error: { code: '23505' },
          })),
          readReplay: vi.fn(async () => ({ data: row, error: null })),
        },
      });
    }

    it('returns the payment already issued for this wallet lookup', async () => {
      const d = deps();
      const response = await startImeiWalletPayment(replayInput(existing), d);
      expect(response.status).toBe(202);
      expect(d.issue).toHaveBeenCalled();
    });

    it('bugfix: re-issues when this wallet flow’s earlier attempt expired unpaid (Codex P2)', async () => {
      const d = deps({ findForPurchase: vi.fn(async () => null) });
      const response = await startImeiWalletPayment(replayInput(existing), d);
      expect(response.status).toBe(202);
      expect(d.wasAttempted).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose: 'imei_check',
          purchaseRef: LOOKUP,
        })
      );
      expect(d.issue).toHaveBeenCalled();
    });

    it('bugfix: keeps a lookup with no wallet attempt in flight, never pays it (Codex P1)', async () => {
      const d = deps({
        findForPurchase: vi.fn(async () => null),
        wasAttempted: vi.fn(async () => false),
      });
      const replay = replayInput(existing) as unknown as {
        replayContext: Record<string, unknown>;
      };
      replay.replayContext = {
        ...replay.replayContext,
        deviceCategory: 'smartphone',
      };
      const response = await startImeiWalletPayment(replay as never, d);
      const body = await response.json();
      expect(body.code).toBe('IDEMPOTENT_REQUEST_IN_FLIGHT');
      expect(d.issue).not.toHaveBeenCalled();
    });

    it('treats a different device as another request', async () => {
      const d = deps();
      const response = await startImeiWalletPayment(
        replayInput({ ...existing, device_category: 'tablet' }),
        d
      );
      expect(response.status).not.toBe(202);
      expect(d.issue).not.toHaveBeenCalled();
    });
  });
  describe('replay after the payment moved on', () => {
    const existing = {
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
    };
    const replay = () =>
      input({
        supabaseAdmin: {
          insertPending: vi.fn(async () => ({
            data: null,
            error: { code: '23505' },
          })),
          readReplay: vi.fn(async () => ({ data: existing, error: null })),
        },
      });

    it('re-asks at the price recorded on the lookup, not today’s price', async () => {
      const d = deps();
      await startImeiWalletPayment(replay(), d);
      expect(d.issue).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ amountKobo: 40000 }),
        })
      );
    });

    it('never issues a second payment once the first was confirmed', async () => {
      const d = deps({
        findForPurchase: vi.fn(async () => ({
          operationId: OP,
          state: 'confirmed' as const,
        })),
      });
      const response = await startImeiWalletPayment(replay(), d);
      expect(d.issue).not.toHaveBeenCalled();
      // bugfix (Codex P2): the operation comes back so delivery can resume.
      expect(response.status).toBe(202);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      await expect(response.json()).resolves.toEqual({
        status: 'payment_pending',
        lookupId: LOOKUP,
        operationId: OP,
        amountKobo: 40000,
      });
    });

    it('hands back a payment under review as such', async () => {
      const d = deps({
        findForPurchase: vi.fn(async () => ({
          operationId: OP,
          state: 'needs_review' as const,
        })),
      });
      const response = await startImeiWalletPayment(replay(), d);
      await expect(response.json()).resolves.toMatchObject({
        status: 'payment_review',
      });
      expect(d.issue).not.toHaveBeenCalled();
    });
  });
  describe('bugfix: replay after provider routing moved (Codex P2)', () => {
    const existing = {
      id: LOOKUP,
      status: 'pending',
      customer_id: 'customer-1',
      merchant_id: 'merchant-1',
      imei_hash: 'a'.repeat(64),
      tier: 'simLock',
      device_category: 'smartphone',
      amount_ngn: 500,
      cached_response: null,
      cached_status: null,
      provider: 'sickw',
    };
    const replay = (row: Record<string, unknown>, provider: string) =>
      input({
        binding: { provider },
        supabaseAdmin: {
          insertPending: vi.fn(async () => ({
            data: null,
            error: { code: '23505' },
          })),
          readReplay: vi.fn(async () => ({ data: row, error: null })),
        },
      });

    it('never re-issues an expired payment for a lookup priced on the old provider', async () => {
      const d = deps({ findForPurchase: vi.fn(async () => null) });
      const response = await startImeiWalletPayment(
        replay(existing, 'petrock'),
        d
      );
      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({
        code: 'PAYMENT_NOT_COMPLETED',
      });
      expect(d.issue).not.toHaveBeenCalled();
    });

    it('never hands back an unpaid payment for a lookup priced on the old provider', async () => {
      const d = deps();
      const response = await startImeiWalletPayment(
        replay({ ...existing, provider: 'petrock' }, 'sickw'),
        d
      );
      expect(response.status).toBe(409);
      expect(d.issue).not.toHaveBeenCalled();
    });

    it('treats an older lookup with no provider recorded as Sickw', async () => {
      const d = deps({ findForPurchase: vi.fn(async () => null) });
      const response = await startImeiWalletPayment(
        replay({ ...existing, provider: null }, 'petrock'),
        d
      );
      expect(response.status).toBe(409);
      expect(d.issue).not.toHaveBeenCalled();
    });

    it('still hands back a payment that already reserved money', async () => {
      const d = deps({
        findForPurchase: vi.fn(async () => ({
          operationId: OP,
          state: 'reserved' as const,
        })),
      });
      const response = await startImeiWalletPayment(
        replay(existing, 'petrock'),
        d
      );
      expect(response.status).toBe(202);
      expect(d.issue).toHaveBeenCalled();
    });

    it('re-issues as before when the provider is unchanged', async () => {
      const d = deps({ findForPurchase: vi.fn(async () => null) });
      const response = await startImeiWalletPayment(
        replay({ ...existing, provider: 'petrock' }, 'petrock'),
        d
      );
      expect(response.status).toBe(202);
      expect(d.issue).toHaveBeenCalled();
    });
  });
});
