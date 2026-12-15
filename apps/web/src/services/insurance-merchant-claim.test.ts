import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimMerchantInsuranceSlot,
  markMerchantClaimFailed,
} from './insurance-merchant-claim';
import {
  basePolicyRow,
  makeClaimSupabase,
} from './insurance-merchant-claim.test-support';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/insurance/config', () => ({
  getInsuranceActivationFinalizeHmacSecret: () => 'test-service-secret',
}));

vi.mock('./insurance-activation-provider', () => ({
  pollRequestOnceOrTwice: vi.fn(),
}));

vi.mock('./insurance-purchase-persistence', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./insurance-purchase-persistence')>();
  return {
    ...actual,
    persistActiveMerchantPolicy: vi.fn(),
  };
});

describe('insurance-merchant-claim slot reservation', () => {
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

  it('marks an aborted merchant processing claim as failed via attested RPC', async () => {
    const { supabase, update, rpc } = makeClaimSupabase({});

    await markMerchantClaimFailed({
      supabase,
      referenceId: 'baci-merch-order-1-item-1',
      orderId: 'order-1',
      merchantId: 'merch-1',
      errorMessage: 'Provider rejected image',
    });

    expect(update).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('fail_merchant_insurance_claim', {
      p_merchant_id: 'merch-1',
      p_order_id: 'order-1',
      p_reference_id: 'baci-merch-order-1-item-1',
      p_failure_reason: 'Provider rejected image',
      p_server_proof: expect.objectContaining({
        version: 'insurance-activation-finalize:v1',
        signature: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    });
  });
});
