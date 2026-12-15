import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { createMyCoverClient } from '@/lib/mycover';
import {
  claimMerchantInsuranceSlot,
  resumeExistingMerchantPurchase,
} from './insurance-merchant-claim';
import {
  basePolicyRow,
  issuedPolicy,
  makeClaimSupabase,
} from './insurance-merchant-claim.test-support';

const mockPollRequest = vi.fn();
const mockPersistActive = vi.fn();

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/insurance/config', () => ({
  getInsuranceActivationFinalizeHmacSecret: () => 'test-service-secret',
}));

vi.mock('./insurance-activation-provider', () => ({
  pollRequestOnceOrTwice: (...args: unknown[]) => mockPollRequest(...args),
}));

vi.mock('./insurance-purchase-persistence', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./insurance-purchase-persistence')>();
  return {
    ...actual,
    persistActiveMerchantPolicy: (...args: unknown[]) =>
      mockPersistActive(...args),
  };
});

describe('insurance-merchant-claim reclaim & resume', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reclaims a stale merchant reservation without a requestId using the existing reference', async () => {
    const { supabase, update } = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          id: 'stale-row-1',
          source: 'merchant_confirm',
          status: 'processing',
          mycover_policy_id: null,
          mycover_policy_number: null,
          mycover_request_id: null,
          mycover_provider_reference_id: null,
          mycover_reference_id: 'baci-merch-orig-ref',
          updated_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
        },
      ],
      reclaimRows: [{ id: 'stale-row-1' }],
    });

    const res = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: 'order-1',
      itemId: 'item-1',
      insuredValue: 500_000,
    });

    expect(res).toEqual({
      claimed: true,
      referenceId: 'baci-merch-orig-ref',
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        mycover_reference_id: 'baci-merch-orig-ref',
      })
    );
  });

  it('does not reclaim fresh or provider-referenced merchant processing reservations without a requestId', async () => {
    const freshSup = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          id: 'fresh-row-1',
          source: 'merchant_confirm',
          status: 'processing',
          mycover_policy_id: null,
          mycover_policy_number: null,
          mycover_request_id: null,
          mycover_provider_reference_id: null,
          mycover_reference_id: 'baci-merch-fresh',
          updated_at: new Date(Date.now() - 30 * 1000).toISOString(),
        },
      ],
    });
    expect(
      await claimMerchantInsuranceSlot({
        supabase: freshSup.supabase,
        basePolicyRow,
        orderId: 'order-1',
        itemId: 'item-1',
        insuredValue: 500_000,
      })
    ).toEqual({
      claimed: false,
      result: {
        success: false,
        status: 'processing',
        requestId: null,
        error:
          'Insurance activation or purchase is already in progress for this item.',
        itemId: 'item-1',
      },
    });
    expect(freshSup.update).not.toHaveBeenCalled();

    const providerRefSup = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          id: 'prov-row-1',
          source: 'merchant_confirm',
          status: 'processing',
          mycover_policy_id: null,
          mycover_policy_number: null,
          mycover_request_id: null,
          mycover_provider_reference_id: 'mc-prov-ref-1',
          mycover_reference_id: 'baci-merch-prov',
          updated_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        },
      ],
    });
    expect(
      await claimMerchantInsuranceSlot({
        supabase: providerRefSup.supabase,
        basePolicyRow,
        orderId: 'order-1',
        itemId: 'item-1',
        insuredValue: 500_000,
      })
    ).toMatchObject({ claimed: false, result: { status: 'processing' } });
    expect(providerRefSup.update).not.toHaveBeenCalled();
  });

  it('resumes an existing merchant attempt to active, failed, or processing without repurchasing', async () => {
    const myCover = {} as NonNullable<ReturnType<typeof createMyCoverClient>>;

    mockPollRequest.mockResolvedValueOnce({
      state: 'completed',
      policy: issuedPolicy,
    });
    mockPersistActive.mockResolvedValueOnce({
      success: true,
      policyNumber: 'MC-POL-100',
      itemId: 'item-1',
    });

    const completed = await resumeExistingMerchantPurchase({
      supabase: makeClaimSupabase({}).supabase,
      myCover,
      basePolicyRow,
      existingReferenceId: 'baci-merch-prev',
      requestId: 'req-merch-9',
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(completed).toEqual({
      success: true,
      policyNumber: 'MC-POL-100',
      itemId: 'item-1',
    });
    expect(mockPersistActive).toHaveBeenCalledWith(
      expect.objectContaining({
        basePolicyRow: expect.objectContaining({
          mycover_reference_id: 'baci-merch-prev',
        }),
        policy: issuedPolicy,
      })
    );

    const failedSup = makeClaimSupabase({});
    mockPollRequest.mockResolvedValueOnce({
      state: 'failed',
      reason: 'Provider declined',
    });
    expect(
      await resumeExistingMerchantPurchase({
        supabase: failedSup.supabase,
        myCover,
        basePolicyRow,
        existingReferenceId: 'baci-merch-prev',
        requestId: 'req-merch-9',
        orderId: 'order-1',
        itemId: 'item-1',
      })
    ).toEqual({ success: false, error: 'Provider declined', itemId: 'item-1' });
    expect(failedSup.update).not.toHaveBeenCalled();
    expect(failedSup.rpc).toHaveBeenCalledWith(
      'fail_merchant_insurance_claim',
      expect.objectContaining({
        p_merchant_id: basePolicyRow.merchant_id,
        p_order_id: 'order-1',
        p_reference_id: 'baci-merch-prev',
        p_failure_reason: 'Provider declined',
        p_server_proof: expect.objectContaining({
          version: 'insurance-activation-finalize:v1',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      })
    );

    mockPollRequest.mockResolvedValueOnce({ state: 'processing' });
    expect(
      await resumeExistingMerchantPurchase({
        supabase: makeClaimSupabase({}).supabase,
        myCover,
        basePolicyRow,
        existingReferenceId: 'baci-merch-prev',
        requestId: 'req-merch-9',
        orderId: 'order-1',
        itemId: 'item-1',
      })
    ).toEqual({
      success: true,
      status: 'processing',
      requestId: 'req-merch-9',
      itemId: 'item-1',
    });
  });

  it('reclaims a confirmed-failed merchant row in place with a distinct retry reference without inserting a duplicate', async () => {
    const { supabase, insert, update } = makeClaimSupabase({
      failedRows: [{ id: 'failed-row-1', status: 'failed' }],
      failedReclaimRows: [{ id: 'failed-row-1' }],
    });

    const res = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: 'order-1',
      itemId: 'item-1',
      insuredValue: 500_000,
    });

    expect(res.claimed).toBe(true);
    if (res.claimed) {
      expect(res.referenceId).toMatch(
        /^baci-merch-order-1-item-1-r\d+-[0-9a-f]{8}$/
      );
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          mycover_reference_id: res.referenceId,
          status: 'processing',
          activation_failure_reason: null,
          mycover_request_id: null,
          mycover_policy_id: null,
        })
      );
    }
    expect(insert).not.toHaveBeenCalled();
  });

  it('routes failed-row reclaim 23505 conflicts into the existing conflict/active handler', async () => {
    const { supabase, insert } = makeClaimSupabase({
      failedRows: [{ id: 'failed-row-1', status: 'failed' }],
      failedReclaimRows: [],
      failedReclaimError: { code: '23505', message: 'duplicate active item' },
      conflictRows: [
        {
          id: 'active-row-1',
          source: 'customer_activation',
          status: 'active',
          mycover_policy_number: 'MC-ACT-1',
        },
      ],
    });

    const res = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: 'order-1',
      itemId: 'item-1',
      insuredValue: 500_000,
    });

    expect(insert).not.toHaveBeenCalled();
    expect(res).toEqual({
      claimed: false,
      result: {
        success: false,
        error: 'Insurance is already active for this item.',
        policyNumber: 'MC-ACT-1',
        itemId: 'item-1',
      },
    });
  });
});
