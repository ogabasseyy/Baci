// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renewMerchantInsurancePolicy } from './insurance-renewal';
import { makeRenewalSupabase } from './insurance-renewal.test-helpers';

const mockCreateMyCoverClient = vi.fn();

vi.mock('@/lib/mycover', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@/lib/mycover');
  return {
    ...actual,
    createMyCoverClient: (...args: unknown[]) =>
      mockCreateMyCoverClient(...args),
  };
});

describe('renewMerchantInsurancePolicy replay and concurrency safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('replays completed, pending, and failed outcomes without calling MyCover again', async () => {
    const renewPolicy = vi.fn();
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });

    const completedReplay = makeRenewalSupabase({
      policy: {
        id: 'pol-1',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-1',
        status: 'active',
        policy_expiry_date: '2027-12-30T00:00:00Z',
        certificate_url: 'https://mycover.ai/cert-renewed.pdf',
        last_renewal_idempotency_key: 'renew-op-imm-1',
        last_renewal_status: 'completed',
        last_renewal_request_id: null,
      },
    });
    await expect(
      renewMerchantInsurancePolicy(completedReplay.supabase, 'merch-1', {
        policyId: 'pol-1',
        idempotencyKey: 'renew-op-imm-1',
      })
    ).resolves.toEqual({
      success: true,
      pending: false,
      policyId: 'pol-1',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert-renewed.pdf',
    });

    const pendingReplay = makeRenewalSupabase({
      policy: {
        id: 'pol-2',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-2',
        status: 'active',
        policy_expiry_date: '2026-12-30T00:00:00Z',
        last_renewal_idempotency_key: 'renew-op-pend-1',
        last_renewal_status: 'pending',
        last_renewal_request_id: 'req-r1',
      },
    });
    await expect(
      renewMerchantInsurancePolicy(pendingReplay.supabase, 'merch-1', {
        policyId: 'pol-2',
        idempotencyKey: 'renew-op-pend-1',
      })
    ).resolves.toEqual({
      success: true,
      pending: true,
      policyId: 'pol-2',
      requestId: 'req-r1',
    });

    const renewPolicyRetry = vi.fn().mockResolvedValue({
      policy: {
        id: 'mc-pol-2b',
        is_active: true,
        expiration_date: '2027-12-30T00:00:00Z',
        certificate_url: 'https://mycover.ai/cert-2b.pdf',
      },
    });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy: renewPolicyRetry });
    const inFlightSameKey = makeRenewalSupabase({
      policy: {
        id: 'pol-2b',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-2b',
        status: 'active',
        policy_expiry_date: '2026-12-30T00:00:00Z',
        last_renewal_idempotency_key: 'renew-op-inflight',
        last_renewal_status: 'pending',
        last_renewal_request_id: null,
      },
    });
    await expect(
      renewMerchantInsurancePolicy(inFlightSameKey.supabase, 'merch-1', {
        policyId: 'pol-2b',
        idempotencyKey: 'renew-op-inflight',
      })
    ).resolves.toEqual({
      success: true,
      pending: false,
      policyId: 'pol-2b',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert-2b.pdf',
    });
    expect(renewPolicyRetry).toHaveBeenCalledWith(
      'mc-pol-2b',
      expect.any(Object),
      'renew-op-inflight'
    );
    expect(inFlightSameKey.updates).toHaveLength(1);
    expect(inFlightSameKey.updates[0].payload.last_renewal_status).toBe(
      'completed'
    );

    mockCreateMyCoverClient.mockReturnValue({
      renewPolicy: vi.fn().mockRejectedValue(new Error('socket hang up')),
    });
    const transientDropDb = makeRenewalSupabase({
      policy: {
        id: 'pol-drop',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-drop',
        status: 'active',
      },
    });
    await expect(
      renewMerchantInsurancePolicy(transientDropDb.supabase, 'merch-1', {
        policyId: 'pol-drop',
        idempotencyKey: 'renew-op-drop',
      })
    ).rejects.toThrow('socket hang up');
    expect(transientDropDb.updates).toHaveLength(1);
    expect(transientDropDb.updates[0].payload.last_renewal_status).toBe(
      'pending'
    );
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });

    const failedReplay = makeRenewalSupabase({
      policy: {
        id: 'pol-3',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-3',
        status: 'active',
        last_renewal_idempotency_key: 'renew-op-fail-replay',
        last_renewal_status: 'failed',
        last_renewal_request_id: 'req-r3',
      },
    });
    await expect(
      renewMerchantInsurancePolicy(failedReplay.supabase, 'merch-1', {
        policyId: 'pol-3',
        idempotencyKey: 'renew-op-fail-replay',
      })
    ).rejects.toMatchObject({ status: 502 });

    expect(renewPolicy).not.toHaveBeenCalled();
  });

  it('rejects concurrent new-key reservations and preserves fast webhook terminal outcomes', async () => {
    const renewPolicy = vi.fn().mockResolvedValue({ request_id: 'req-r9' });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });

    const blockedReservation = makeRenewalSupabase({
      policy: {
        id: 'pol-4',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-4',
        status: 'active',
        last_renewal_idempotency_key: 'other-key',
        last_renewal_status: 'completed',
      },
      reserveRow: null,
    });
    await expect(
      renewMerchantInsurancePolicy(blockedReservation.supabase, 'merch-1', {
        policyId: 'pol-4',
        idempotencyKey: 'renew-op-new-key',
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(renewPolicy).not.toHaveBeenCalled();

    const fastCompleted = makeRenewalSupabase({
      policy: {
        id: 'pol-5',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-5',
        status: 'active',
        policy_expiry_date: '2026-12-20T00:00:00Z',
      },
      asyncUpdateMatched: false,
      reconciledRow: {
        policy_expiry_date: '2027-12-20T00:00:00Z',
        certificate_url: 'https://mycover.ai/cert-fast.pdf',
        last_renewal_status: 'completed',
        last_renewal_request_id: null,
      },
    });
    await expect(
      renewMerchantInsurancePolicy(fastCompleted.supabase, 'merch-1', {
        policyId: 'pol-5',
        idempotencyKey: 'renew-op-fast-completed',
      })
    ).resolves.toEqual({
      success: true,
      pending: false,
      policyId: 'pol-5',
      newExpiryDate: '2027-12-20T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert-fast.pdf',
    });

    const fastFailed = makeRenewalSupabase({
      policy: {
        id: 'pol-6',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-6',
        status: 'active',
        policy_expiry_date: '2026-12-20T00:00:00Z',
      },
      asyncUpdateMatched: false,
      reconciledRow: {
        policy_expiry_date: '2026-12-20T00:00:00Z',
        certificate_url: null,
        last_renewal_status: 'failed',
        last_renewal_request_id: null,
      },
    });
    await expect(
      renewMerchantInsurancePolicy(fastFailed.supabase, 'merch-1', {
        policyId: 'pol-6',
        idempotencyKey: 'renew-op-fast-failed',
      })
    ).rejects.toMatchObject({ status: 502 });
  });
});
