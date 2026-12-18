import { describe, expect, it, vi } from 'vitest';
import { verifyAbandonedPaystackAttemptEvidence } from './verify-abandoned-paystack-attempt-evidence';

const baseAttempt = {
  amount: 286804.78,
  currency: 'NGN',
  gateway_reference: 'BAC-DSZWX09QSUY3',
};

const baseData = {
  id: 123,
  status: 'success',
  reference: 'BAC-DSZWX09QSUY3',
  amount: 28_880_478,
  requested_amount: 28_680_478,
  fees: 200_000,
  currency: 'NGN',
  channel: 'bank_transfer',
  paid_at: '2026-12-07T10:00:00.000Z',
  created_at: '2026-12-07T09:59:00.000Z',
  customer: {
    id: 1,
    email: 'buyer@example.com',
    customer_code: 'CUS_1',
    first_name: null,
    last_name: null,
    phone: null,
  },
  metadata: null,
  subaccount: { subaccount_code: 'ACCT_store' },
  fees_split: {
    paystack: 200_000,
    integration: 0,
    subaccount: 28_680_478,
  },
} as never;

describe('verifyAbandonedPaystackAttemptEvidence', () => {
  it('certifies valid unbound Paystack surcharge and matches attempt principal', async () => {
    const data = structuredClone(baseData) as Record<string, unknown>;
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: null,
      }),
    } as never;

    const outcome = await verifyAbandonedPaystackAttemptEvidence({
      attempt: baseAttempt,
      data: data as never,
      supabase,
    });

    expect(outcome).toEqual({ action: 'continue', mismatchKind: null });
    expect(data.baci_paystack_checkout_customer_fee_minor).toBe(200_000);
  });

  it('holds when bound capture evidence is pending and flags review outcomes', async () => {
    const retrySupabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'awaiting_evidence' },
        error: null,
      }),
    } as never;
    await expect(
      verifyAbandonedPaystackAttemptEvidence({
        attempt: baseAttempt,
        data: structuredClone(baseData) as never,
        supabase: retrySupabase,
      })
    ).resolves.toEqual({
      action: 'hold',
      reason: 'capture_evidence_pending',
    });

    const reviewSupabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { outcome: 'review' },
        error: null,
      }),
    } as never;
    await expect(
      verifyAbandonedPaystackAttemptEvidence({
        attempt: baseAttempt,
        data: structuredClone(baseData) as never,
        supabase: reviewSupabase,
      })
    ).resolves.toEqual({
      action: 'continue',
      mismatchKind: 'paid_order_capture_requires_review',
    });
  });

  it('reports mismatch when principal does not match after fee rejection', async () => {
    const data = {
      ...(structuredClone(baseData) as Record<string, unknown>),
      fees: 199_999,
    };
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: null,
      }),
    } as never;

    await expect(
      verifyAbandonedPaystackAttemptEvidence({
        attempt: baseAttempt,
        data: data as never,
        supabase,
      })
    ).resolves.toEqual({
      action: 'continue',
      mismatchKind: 'payment_evidence_mismatch',
    });
  });
});
