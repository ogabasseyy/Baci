import { describe, expect, it, vi } from 'vitest';
import type { WedgedOrderSweepSummary } from './reconcile-wedged-gateway-orders.types';
import { verifyWedgedGatewayEvidence } from './verify-wedged-gateway-evidence';

function makeCandidate() {
  return {
    amount: 286804.78,
    created_at: '2026-12-07T09:00:00.000Z',
    currency: 'NGN',
    gateway: 'paystack' as const,
    gateway_reference: 'BAC-DSZWX09QSUY3',
    id: 'txn-1',
    merchant_id: 'merchant-1',
    metadata: null,
    order_id: 'order-1',
    platform_fee: 0,
    status: 'pending',
  };
}

function makeSummary(): WedgedOrderSweepSummary {
  return {
    checked: 0,
    detectedUnhealable: [],
    failed: [],
    healed: [],
    reviewsFiled: [],
    skipped: [],
  };
}

describe('verifyWedgedGatewayEvidence', () => {
  it('certifies valid unbound Paystack surcharges and allows finalization', async () => {
    const response: Record<string, unknown> = {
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
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: null,
      }),
    } as never;
    const summary = makeSummary();

    const result = await verifyWedgedGatewayEvidence({
      candidate: makeCandidate(),
      summary,
      supabase,
      verification: {
        amount: 288804.78,
        currency: 'NGN',
        ok: true,
        response,
      },
    });

    expect(result).toEqual({ ok: true });
    expect(response.baci_paystack_checkout_customer_fee_minor).toBe(200_000);
    expect(summary.skipped).toEqual([]);
  });

  it('skips without retiring when bound capture evidence is temporarily unavailable', async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'awaiting_evidence' },
        error: null,
      }),
    } as never;
    const summary = makeSummary();

    const result = await verifyWedgedGatewayEvidence({
      candidate: makeCandidate(),
      summary,
      supabase,
      verification: {
        amount: 288804.78,
        currency: 'NGN',
        ok: true,
        response: {
          amount: 28_880_478,
          requested_amount: 28_680_478,
        },
      },
    });

    expect(result).toEqual({ ok: false });
    expect(summary.skipped).toEqual([
      { reason: 'capture_awaiting_evidence', transactionId: 'txn-1' },
    ]);
  });

  it('requests review retirement when bound capture returns review or unapplied', async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'review' },
        error: null,
      }),
    } as never;
    const summary = makeSummary();

    const result = await verifyWedgedGatewayEvidence({
      candidate: makeCandidate(),
      summary,
      supabase,
      verification: {
        amount: 288804.78,
        currency: 'NGN',
        ok: true,
        response: {
          amount: 28_880_478,
          requested_amount: 28_680_478,
        },
      },
    });

    expect(result).toEqual({
      ok: false,
      retire: {
        reason: expect.stringContaining('BAC-DSZWX09QSUY3'),
        resolution: 'paid_order_capture_requires_review',
      },
    });
    expect(summary.skipped).toEqual([
      { reason: 'paid_order_capture_requires_review', transactionId: 'txn-1' },
    ]);
  });
});
