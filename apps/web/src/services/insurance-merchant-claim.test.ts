import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { createMyCoverClient, MyCoverPolicy } from '@/lib/mycover';
import {
  claimMerchantInsuranceSlot,
  markMerchantClaimFailed,
  resumeExistingMerchantPurchase,
} from './insurance-merchant-claim';
import type { BaseMerchantPolicyRow } from './insurance-purchase-persistence';

const mockPollRequest = vi.fn();
const mockPersistActive = vi.fn();

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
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

const basePolicyRow: BaseMerchantPolicyRow = {
  order_id: 'order-1',
  order_item_id: 'item-1',
  customer_id: 'cust-1',
  merchant_id: 'merch-1',
  mycover_product_id: 'prod-mc-1',
  mycover_reference_id: 'baci-merch-order-1-item-1',
  coverage_amount: 500_000,
  policy_type: 'gadget',
  provider_name: 'Sovereign Trust Insurance Plc',
  customer_name: 'Ada Lovelace',
  customer_email: 'ada@example.com',
  customer_phone: '+2348000000000',
  items_insured: { product_name: 'iPhone 15' },
  source: 'merchant_confirm',
};

const issuedPolicy: MyCoverPolicy = {
  id: 'mc-pol-1',
  policy_number: 'MC-POL-100',
  purchase_id: 'mc-pur-1',
  customer_id: 'mc-cust-1',
  amount: '25000',
  is_active: true,
  certificate_url: 'https://mycover.ai/cert.pdf',
  start_date: '2026-01-01T00:00:00Z',
  expiration_date: '2027-01-01T00:00:00Z',
  product_id: 'prod-mc-1',
  provider_id: 'prov-1',
};

function makeClaimSupabase(options: {
  legacyRows?: unknown[];
  failedRows?: unknown[];
  failedError?: { code?: string; message: string } | null;
  insertError?: { code?: string; message: string } | null;
  conflictRows?: unknown[];
  reclaimRows?: unknown[];
  failedReclaimRows?: unknown[];
  failedReclaimError?: { code?: string; message: string } | null;
}) {
  const insert = vi
    .fn()
    .mockResolvedValue({ error: options.insertError ?? null });
  const eqStatus = vi.fn().mockResolvedValue({ error: null });
  let updateTarget: 'processing' | 'failed' | null = null;
  const selectReclaim = vi.fn().mockImplementation(() => {
    if (updateTarget === 'failed') {
      return Promise.resolve({
        data: options.failedReclaimRows ?? [{ id: 'failed-row-1' }],
        error: options.failedReclaimError ?? null,
      });
    }
    return Promise.resolve({
      data: options.reclaimRows ?? [{ id: 'stale-row-1' }],
      error: null,
    });
  });
  const updateChain = {
    eq: vi.fn((col: string, val: unknown) => {
      if (col === 'status' && val === 'failed') {
        updateTarget = 'failed';
        return updateChain;
      }
      if (col === 'status' && val === 'processing') {
        updateTarget = 'processing';
        return !options.reclaimRows ? eqStatus(col, val) : updateChain;
      }
      return updateChain;
    }),
    is: vi.fn(() => updateChain),
    select: selectReclaim,
  };
  const update = vi.fn(() => {
    updateTarget = null;
    return updateChain;
  });

  const supabase = {
    from: vi.fn(() => {
      const selectState = { isLegacy: false, isFailed: false };
      const selectChain = {
        eq: (col: string, val: unknown) => {
          if (col === 'status' && val === 'failed') {
            selectState.isFailed = true;
          }
          return selectChain;
        },
        is: (_col: string, val: unknown) => {
          if (val === null) selectState.isLegacy = true;
          return selectChain;
        },
        in: () => selectChain,
        limit: vi.fn().mockImplementation(() => {
          if (selectState.isLegacy) {
            return Promise.resolve({
              data: options.legacyRows ?? [],
              error: null,
            });
          }
          if (selectState.isFailed) {
            return Promise.resolve({
              data: options.failedRows ?? [],
              error: options.failedError ?? null,
            });
          }
          return Promise.resolve({
            data: options.conflictRows ?? [],
            error: null,
          });
        }),
      };
      return {
        insert,
        update,
        select: () => selectChain,
      };
    }),
  } as unknown as SupabaseClient;

  return { supabase, insert, update, eqStatus };
}

describe('insurance-merchant-claim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('claims a new processing slot atomically when no existing policy exists', async () => {
    const { supabase, insert } = makeClaimSupabase({});

    const res = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: 'order-1',
      itemId: 'item-1',
      insuredValue: 500_000,
    });

    expect(res).toEqual({
      claimed: true,
      referenceId: 'baci-merch-order-1-item-1',
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        order_id: 'order-1',
        order_item_id: 'item-1',
        mycover_policy_id: null,
        premium_amount: 25_000,
        status: 'processing',
        source: 'merchant_confirm',
      })
    );
  });

  it('blocks claim when a legacy order-level policy exists', async () => {
    const { supabase, insert } = makeClaimSupabase({
      legacyRows: [
        { id: 'pol-leg', status: 'active', mycover_policy_number: 'MC-OLD' },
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
        error: 'Insurance is already active or processing for this order.',
        policyNumber: 'MC-OLD',
        itemId: 'item-1',
      },
    });
  });

  it('returns resume details on 23505 when a merchant processing attempt already has a requestId', async () => {
    const { supabase } = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          source: 'merchant_confirm',
          status: 'processing',
          mycover_policy_id: null,
          mycover_policy_number: null,
          mycover_request_id: 'req-merch-9',
          mycover_reference_id: 'baci-merch-prev-ref',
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

    expect(res).toEqual({
      claimed: false,
      resumeRequestId: 'req-merch-9',
      existingReferenceId: 'baci-merch-prev-ref',
    });
  });

  it('blocks claim on 23505 when a customer-activated processing or active row owns the item', async () => {
    const activeCustomer = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          source: 'customer_activation',
          status: 'active',
          mycover_policy_id: 'mc-pol-cust',
          mycover_policy_number: 'MC-ACT-1',
          mycover_request_id: 'req-cust-1',
        },
      ],
    });

    expect(
      await claimMerchantInsuranceSlot({
        supabase: activeCustomer.supabase,
        basePolicyRow,
        orderId: 'order-1',
        itemId: 'item-1',
        insuredValue: 500_000,
      })
    ).toEqual({
      claimed: false,
      result: {
        success: false,
        error: 'Insurance is already active for this item.',
        policyNumber: 'MC-ACT-1',
        itemId: 'item-1',
      },
    });

    const processingCustomer = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          source: 'customer_activation',
          status: 'processing',
          mycover_policy_id: null,
          mycover_policy_number: null,
          mycover_request_id: 'req-cust-77',
        },
      ],
    });

    expect(
      await claimMerchantInsuranceSlot({
        supabase: processingCustomer.supabase,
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
        requestId: 'req-cust-77',
        error:
          'Insurance activation or purchase is already in progress for this item.',
        itemId: 'item-1',
      },
    });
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
    expect(failedSup.update).toHaveBeenCalledWith({
      status: 'failed',
      activation_failure_reason: 'Provider declined',
    });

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

  it('marks an aborted merchant processing claim as failed', async () => {
    const { supabase, update, eqStatus } = makeClaimSupabase({});

    await markMerchantClaimFailed({
      supabase,
      referenceId: 'baci-merch-order-1-item-1',
      orderId: 'order-1',
      merchantId: 'merch-1',
      errorMessage: 'Provider rejected image',
    });

    expect(update).toHaveBeenCalledWith({
      status: 'failed',
      activation_failure_reason: 'Provider rejected image',
    });
    expect(eqStatus).toHaveBeenCalledWith('status', 'processing');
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
