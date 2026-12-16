// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyCoverError } from '@/lib/mycover';
import {
  InsuranceRenewalError,
  renewMerchantInsurancePolicy,
} from './insurance-renewal';

const mockCreateMyCoverClient = vi.fn();

vi.mock('@/lib/mycover', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@/lib/mycover');
  return {
    ...actual,
    createMyCoverClient: (...args: unknown[]) =>
      mockCreateMyCoverClient(...args),
  };
});

function makeRenewalSupabase(
  policy: Record<string, unknown> | null,
  updateError: { message: string } | null = null
) {
  const eqMerchantUpdate = vi.fn().mockResolvedValue({ error: updateError });
  const eqIdUpdate = vi.fn(() => ({ eq: eqMerchantUpdate }));
  const update = vi.fn(() => ({ eq: eqIdUpdate }));
  return {
    update,
    supabase: {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: policy, error: null }),
            }),
          }),
        }),
        update,
      })),
    } as unknown as SupabaseClient,
  };
}

describe('renewMerchantInsurancePolicy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns preview quote cleanly via computePrice without mutating DB', async () => {
    const computePrice = vi.fn().mockResolvedValue({ amount: '30000' });
    mockCreateMyCoverClient.mockReturnValue({ computePrice });
    const { supabase, update } = makeRenewalSupabase({
      id: 'pol-1',
      merchant_id: 'merch-1',
      mycover_policy_id: 'mc-pol-1',
      mycover_product_id: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
      mycover_policy_number: 'MCA-1',
      status: 'active',
      policy_expiry_date: '2026-12-30T00:00:00Z',
      coverage_amount: 900_000,
      premium_amount: 30_000,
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
    expect(update).not.toHaveBeenCalled();
  });

  it('renews immediately when MyCover returns updated policy expiry date', async () => {
    const renewPolicy = vi.fn().mockResolvedValue({
      policy: {
        id: 'mc-pol-1',
        is_active: true,
        expiration_date: '2027-12-30T00:00:00Z',
        certificate_url: 'https://mycover.ai/cert-renewed.pdf',
      },
    });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });
    const { supabase, update } = makeRenewalSupabase({
      id: 'pol-1',
      merchant_id: 'merch-1',
      mycover_policy_id: 'mc-pol-1',
      mycover_product_id: null,
      mycover_policy_number: 'MCA-1',
      status: 'active',
      policy_expiry_date: '2026-12-30T00:00:00Z',
      coverage_amount: 500_000,
      premium_amount: 25_000,
    });

    const res = await renewMerchantInsurancePolicy(supabase, 'merch-1', {
      policyId: 'pol-1',
    });

    expect(res).toEqual({
      success: true,
      pending: false,
      policyId: 'pol-1',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert-renewed.pdf',
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'active',
        policy_expiry_date: '2027-12-30T00:00:00Z',
        expiry_reminder_sent_at: null,
      })
    );
  });

  it('stores mycover_request_id when renewal is async and rejects expired or cancelled policies', async () => {
    const renewPolicy = vi.fn().mockResolvedValue({ request_id: 'req-r1' });
    mockCreateMyCoverClient.mockReturnValue({ renewPolicy });
    const { supabase, update } = makeRenewalSupabase({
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
    });

    const pending = await renewMerchantInsurancePolicy(supabase, 'merch-1', {
      policyId: 'pol-1',
    });
    expect(pending).toEqual({
      success: true,
      pending: true,
      policyId: 'pol-1',
      requestId: 'req-r1',
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ mycover_request_id: 'req-r1' })
    );

    const expired = makeRenewalSupabase({
      id: 'pol-expired',
      merchant_id: 'merch-1',
      mycover_policy_id: 'mc-pol-exp',
      status: 'expired',
    });
    await expect(
      renewMerchantInsurancePolicy(expired.supabase, 'merch-1', {
        policyId: 'pol-expired',
      })
    ).rejects.toMatchObject({ status: 409 });

    const cancelled = makeRenewalSupabase({
      id: 'pol-2',
      merchant_id: 'merch-1',
      mycover_policy_id: 'mc-pol-2',
      status: 'cancelled',
    });
    await expect(
      renewMerchantInsurancePolicy(cancelled.supabase, 'merch-1', {
        policyId: 'pol-2',
      })
    ).rejects.toBeInstanceOf(InsuranceRenewalError);

    mockCreateMyCoverClient.mockReturnValue({
      renewPolicy: vi
        .fn()
        .mockRejectedValue(new MyCoverError('Insufficient wallet', 402)),
    });
    await expect(
      renewMerchantInsurancePolicy(supabase, 'merch-1', { policyId: 'pol-1' })
    ).rejects.toMatchObject({ status: 402, message: 'Insufficient wallet' });

    const asyncDbError = makeRenewalSupabase(
      {
        id: 'pol-async-err',
        merchant_id: 'merch-1',
        mycover_policy_id: 'mc-pol-async',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'active',
        policy_expiry_date: '2026-12-20T00:00:00Z',
        coverage_amount: 500_000,
        premium_amount: 25_000,
      },
      { message: 'db write failed' }
    );
    mockCreateMyCoverClient.mockReturnValue({
      renewPolicy: vi.fn().mockResolvedValue({ request_id: 'req-r2' }),
    });
    await expect(
      renewMerchantInsurancePolicy(asyncDbError.supabase, 'merch-1', {
        policyId: 'pol-async-err',
      })
    ).rejects.toMatchObject({ status: 500, message: 'db write failed' });
  });
});
