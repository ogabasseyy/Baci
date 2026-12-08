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
});
