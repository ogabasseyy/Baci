import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  retireTerminalSideEffectDrain: vi.fn(),
  verifyGatewayCharge: vi.fn(),
}));

vi.mock('@/lib/payments/retire-terminal-side-effect-drain', () => ({
  retireTerminalSideEffectDrain: mocks.retireTerminalSideEffectDrain,
}));

type VerifyGatewayChargeModule =
  typeof import('@/lib/payments/verify-gateway-charge');

vi.mock('@/lib/payments/verify-gateway-charge', async (importOriginal) => ({
  ...(await importOriginal<VerifyGatewayChargeModule>()),
  verifyGatewayCharge: mocks.verifyGatewayCharge,
}));

import { resolveDrainedGatewayResponse } from './resolve-drained-gateway-response';

const surchargePayload = {
  status: 'success',
  reference: 'BAC-DSZWX09QSUY3',
  currency: 'NGN',
  channel: 'bank_transfer',
  amount: 28_880_478,
  requested_amount: 28_680_478,
  fees: 200_000,
  subaccount: { subaccount_code: 'ACCT_store' },
  fees_split: {
    paystack: 200_000,
    integration: 0,
    subaccount: 28_680_478,
  },
};

describe('resolveDrainedGatewayResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('re-verifies uncertified Paystack surcharge payloads and certifies untracked orders', async () => {
    const fresh = { ...surchargePayload };
    mocks.verifyGatewayCharge.mockResolvedValue({ ok: true, response: fresh });
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: null,
      }),
    } as never;

    const result = await resolveDrainedGatewayResponse({
      fileWedgeReview: vi.fn() as never,
      gateway: 'paystack',
      orderId: 'order-1',
      supabase,
      txn: {
        created_at: '2026-12-07T10:00:00.000Z',
        gateway_reference: 'BAC-DSZWX09QSUY3',
        gateway_response: { ...surchargePayload },
        id: 'txn-1',
        metadata: null,
      },
    });

    expect(mocks.verifyGatewayCharge).toHaveBeenCalledWith(
      'paystack',
      'BAC-DSZWX09QSUY3',
      undefined,
      undefined
    );
    expect(result).toEqual({
      ok: true,
      gatewayResponse: expect.objectContaining({
        baci_paystack_checkout_customer_fee_minor: 200_000,
      }),
    });
  });

  it('skips when bound capture resolution is temporarily unavailable', async () => {
    mocks.verifyGatewayCharge.mockResolvedValue({
      ok: true,
      response: { ...surchargePayload },
    });
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'awaiting_evidence' },
        error: null,
      }),
    } as never;

    const result = await resolveDrainedGatewayResponse({
      fileWedgeReview: vi.fn() as never,
      gateway: 'paystack',
      orderId: 'order-1',
      supabase,
      txn: {
        created_at: '2026-12-07T10:00:00.000Z',
        gateway_reference: 'BAC-DSZWX09QSUY3',
        gateway_response: null,
        id: 'txn-1',
        metadata: null,
      },
    });

    expect(result).toEqual({
      ok: false,
      outcome: { action: 'skipped', reason: 'capture_awaiting_evidence' },
    });
    expect(mocks.retireTerminalSideEffectDrain).not.toHaveBeenCalled();
  });

  it('retires terminally when bound capture requires reconciliation review', async () => {
    mocks.verifyGatewayCharge.mockResolvedValue({
      ok: true,
      response: { ...surchargePayload },
    });
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'review' },
        error: null,
      }),
    } as never;

    const result = await resolveDrainedGatewayResponse({
      fileWedgeReview: vi.fn() as never,
      gateway: 'paystack',
      orderId: 'order-1',
      supabase,
      txn: {
        created_at: '2026-12-07T10:00:00.000Z',
        gateway_reference: 'BAC-DSZWX09QSUY3',
        gateway_response: null,
        id: 'txn-1',
        metadata: null,
      },
    });

    expect(result).toEqual({
      ok: false,
      outcome: {
        action: 'skipped',
        reason: 'paid_order_capture_requires_review',
      },
    });
    expect(mocks.retireTerminalSideEffectDrain).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: 'paid_order_capture_requires_review',
      })
    );
  });

  it('does not skip certification for drained payloads with stringified amount, requested_amount, and fees', async () => {
    const stringifiedPayload = {
      ...surchargePayload,
      amount: '28880478',
      requested_amount: '28680478',
      fees: '200000',
      fees_split: {
        paystack: '200000',
        integration: '0',
        subaccount: '28680478',
      },
    };
    mocks.verifyGatewayCharge.mockResolvedValue({
      ok: true,
      response: { ...stringifiedPayload },
    });
    const rpc = vi.fn().mockResolvedValue({
      data: { outcome: 'ready', customerFeeMinor: 200_000 },
      error: null,
    });

    const result = await resolveDrainedGatewayResponse({
      fileWedgeReview: vi.fn() as never,
      gateway: 'paystack',
      orderId: 'order-1',
      supabase: { rpc } as never,
      txn: {
        created_at: '2026-12-07T10:00:00.000Z',
        gateway_reference: 'BAC-DSZWX09QSUY3',
        gateway_response: { ...stringifiedPayload },
        id: 'txn-1',
        metadata: null,
      },
    });

    expect(mocks.verifyGatewayCharge).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      'resolve_paid_order_checkout_capture',
      expect.objectContaining({
        p_reference: 'BAC-DSZWX09QSUY3',
        p_verified: expect.objectContaining({
          amount: 28_880_478,
          requested_amount: 28_680_478,
          fees: 200_000,
        }),
      })
    );
    expect(result).toEqual({
      ok: true,
      gatewayResponse: expect.objectContaining({
        amount: 28_880_478,
        requested_amount: 28_680_478,
        fees: 200_000,
        baci_paystack_checkout_customer_fee_minor: 200_000,
      }),
    });
  });
});
it.each([
  'BAC-OGK-ABCDEFGHIJKL-0bafe22156d2698c',
  'BAC-ABCDEFGHIJKL',
])('requires a fresh check for Kora %s even with cached evidence', async (ref) => {
  mocks.verifyGatewayCharge.mockResolvedValue({
    ok: false,
    reason: 'unavailable',
  });
  const result = await resolveDrainedGatewayResponse({
    fileWedgeReview: vi.fn() as never,
    gateway: 'korapay',
    orderId: 'order-1',
    supabase: {} as never,
    txn: {
      created_at: '2026-12-01',
      gateway_reference: ref,
      gateway_response: { status: 'success' },
      id: 'txn-1',
      metadata: null,
    },
  });
  expect(result.ok).toBe(false);
});
it('holds a shared Kora retry when the verified gross is different', async () => {
  mocks.verifyGatewayCharge.mockResolvedValue({
    ok: true,
    amount: 999.99,
    currency: 'NGN',
    response: { amount: 999.99, fee: 25 },
  });
  const result = await resolveDrainedGatewayResponse({
    fileWedgeReview: vi.fn() as never,
    gateway: 'korapay',
    orderId: 'order-1',
    supabase: {} as never,
    txn: {
      amount: '1000',
      created_at: '2026-12-01',
      gateway_reference: 'BAC-ABCDEFGHIJKL',
      gateway_response: null,
      id: 'txn-1',
      metadata: null,
    },
  });
  expect(result.ok).toBe(false);
});
