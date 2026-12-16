// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyCoverError } from '@/lib/mycover';
import {
  InsuranceRenewalError,
  renewMerchantInsurancePolicy,
} from './insurance-renewal';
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

describe('renewMerchantInsurancePolicy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns preview quote cleanly via computePrice without mutating DB', async () => {
    const computePrice = vi.fn().mockResolvedValue({ amount: '30000' });
    mockCreateMyCoverClient.mockReturnValue({ computePrice });
    const { supabase, updates } = makeRenewalSupabase({
      policy: {
        id: 'pol-1',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-1',
        mycover_product_id: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
        mycover_policy_number: 'MCA-1',
        status: 'active',
        policy_expiry_date: '2026-12-30T00:00:00Z',
        coverage_amount: 900_000,
        premium_amount: 30_000,
      },
    });

    const res = await renewMerchantInsurancePolicy(supabase, 'merch-1', {
      policyId: 'pol-1',
      previewOnly: true,
    });

    expect(res).toEqual({
      success: true,
      previewOnly: true,
      policyId: 'pol-1',
      estimatedPremium: 30_000,
    });
    expect(updates).toHaveLength(0);
  });

  it('reserves before calling MyCover and completes immediate renewals', async () => {
    const renewPolicy = vi.fn().mockResolvedValue({
      policy: {
        id: 'mc-pol-1',
        is_active: true,
        expiration_date: '2027-12-30T00:00:00Z',
        certificate_url: 'https://mycover.ai/cert-renewed.pdf',
      },
    });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });
    const { supabase, updates } = makeRenewalSupabase({
      policy: {
        id: 'pol-1',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-1',
        mycover_product_id: null,
        mycover_policy_number: 'MCA-1',
        status: 'active',
        policy_expiry_date: '2026-12-30T00:00:00Z',
        coverage_amount: 500_000,
        premium_amount: 25_000,
      },
    });

    const res = await renewMerchantInsurancePolicy(supabase, 'merch-1', {
      policyId: 'pol-1',
      idempotencyKey: 'renew-op-imm-1',
    });

    expect(res).toEqual({
      success: true,
      pending: false,
      policyId: 'pol-1',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert-renewed.pdf',
    });
    expect(updates[0].payload).toMatchObject({
      last_renewal_idempotency_key: 'renew-op-imm-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: null,
    });
    expect(updates[1].payload).toMatchObject({
      status: 'active',
      policy_expiry_date: '2027-12-30T00:00:00Z',
      expiry_reminder_sent_at: null,
      last_renewal_status: 'completed',
    });
  });

  it('stores pending async requestId, rejects terminal statuses, and marks failed provider responses as failed', async () => {
    const renewPolicy = vi.fn().mockResolvedValue({ request_id: 'req-r1' });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });
    const asyncDb = makeRenewalSupabase({
      policy: {
        id: 'pol-1',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-1',
        mycover_product_id: 'prod-1',
        mycover_policy_number: 'MCA-1',
        mycover_request_id: null,
        status: 'active',
        policy_expiry_date: '2026-12-20T00:00:00Z',
        coverage_amount: 500_000,
        premium_amount: 25_000,
      },
    });

    const pending = await renewMerchantInsurancePolicy(
      asyncDb.supabase,
      'merch-1',
      { policyId: 'pol-1', idempotencyKey: 'renew-op-async-1' }
    );
    expect(pending).toEqual({
      success: true,
      pending: true,
      policyId: 'pol-1',
      requestId: 'req-r1',
    });
    expect(asyncDb.updates[1].payload).toMatchObject({
      mycover_request_id: 'req-r1',
      last_renewal_idempotency_key: 'renew-op-async-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: 'req-r1',
    });

    for (const badStatus of ['expired', 'cancelled']) {
      const blocked = makeRenewalSupabase({
        policy: {
          id: `pol-${badStatus}`,
          merchant_id: 'merch-1',
          mycover_policy_id: 'mc-pol-blocked',
          status: badStatus,
        },
      });
      await expect(
        renewMerchantInsurancePolicy(blocked.supabase, 'merch-1', {
          policyId: `pol-${badStatus}`,
          idempotencyKey: `renew-op-${badStatus}`,
        })
      ).rejects.toBeInstanceOf(InsuranceRenewalError);
    }

    mockCreateMyCoverClient.mockReturnValue({
      renewPolicy: vi
        .fn()
        .mockRejectedValue(new MyCoverError('Insufficient wallet', 402)),
    });
    const providerErrDb = makeRenewalSupabase({
      policy: {
        id: 'pol-1',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-1',
        status: 'active',
      },
    });
    await expect(
      renewMerchantInsurancePolicy(providerErrDb.supabase, 'merch-1', {
        policyId: 'pol-1',
        idempotencyKey: 'renew-op-err-1',
      })
    ).rejects.toMatchObject({ status: 402, message: 'Insufficient wallet' });
    expect(providerErrDb.updates[1].payload.last_renewal_status).toBe('failed');

    for (const badResp of [{ status: 'failed' }, { status: 'processing' }]) {
      const badRespDb = makeRenewalSupabase({
        policy: {
          id: 'pol-bad-resp',
          merchant_id: 'merch-1',
          mycover_policy_id: 'mc-pol-bad',
          status: 'active',
        },
      });
      mockCreateMyCoverClient.mockReturnValue({
        renewPolicy: vi.fn().mockResolvedValue(badResp),
      });
      await expect(
        renewMerchantInsurancePolicy(badRespDb.supabase, 'merch-1', {
          policyId: 'pol-bad-resp',
          idempotencyKey: `renew-op-${badResp.status}`,
        })
      ).rejects.toMatchObject({ status: 502 });
      expect(badRespDb.updates[1].payload.last_renewal_status).toBe('failed');
    }

    const asyncDbError = makeRenewalSupabase({
      policy: {
        id: 'pol-async-err',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-async',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'active',
        policy_expiry_date: '2026-12-20T00:00:00Z',
        coverage_amount: 500_000,
        premium_amount: 25_000,
      },
      finalUpdateError: { message: 'db write failed' },
    });
    mockCreateMyCoverClient.mockReturnValue({
      renewPolicy: vi.fn().mockResolvedValue({ request_id: 'req-r2' }),
    });
    await expect(
      renewMerchantInsurancePolicy(asyncDbError.supabase, 'merch-1', {
        policyId: 'pol-async-err',
        idempotencyKey: 'renew-op-async-err-1',
      })
    ).rejects.toMatchObject({ status: 500, message: 'db write failed' });
  });
});
