import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  claimMerchantInsuranceSlot,
  markMerchantClaimFailed,
} from './insurance-merchant-claim';
import type { BaseMerchantPolicyRow } from './insurance-purchase-persistence';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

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

function makeClaimSupabase(options: {
  legacyRows?: unknown[];
  insertError?: { code?: string; message: string } | null;
  conflictRows?: unknown[];
}) {
  let selectCall = 0;
  const insert = vi
    .fn()
    .mockResolvedValue({ error: options.insertError ?? null });
  const eqStatus = vi.fn().mockResolvedValue({ error: null });
  const eqSource = vi.fn(() => ({ eq: eqStatus }));
  const eqMerchantUpdate = vi.fn(() => ({ eq: eqSource }));
  const eqOrderUpdate = vi.fn(() => ({ eq: eqMerchantUpdate }));
  const eqRefUpdate = vi.fn(() => ({ eq: eqOrderUpdate }));
  const update = vi.fn(() => ({ eq: eqRefUpdate }));

  const supabase = {
    from: vi.fn(() => ({
      insert,
      update,
      select: () => ({
        eq: () => ({
          eq: () => ({
            is: () => ({
              in: () => ({
                limit: vi.fn().mockResolvedValue({
                  data: options.legacyRows ?? [],
                  error: null,
                }),
              }),
            }),
            eq: () => ({
              in: () => ({
                limit: vi.fn().mockResolvedValue({
                  data: selectCall++ >= 0 ? (options.conflictRows ?? []) : [],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    })),
  } as unknown as SupabaseClient;

  return { supabase, insert, update, eqStatus };
}

describe('insurance-merchant-claim', () => {
  it('claims a new processing slot atomically when no existing policy exists', async () => {
    const { supabase, insert } = makeClaimSupabase({});

    const res = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: 'order-1',
      itemId: 'item-1',
      insuredValue: 500_000,
    });

    expect(res).toEqual({ claimed: true });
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

  it('blocks claim on 23505 when a customer-activated active policy owns the item', async () => {
    const { supabase } = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          status: 'active',
          mycover_policy_number: 'MC-ACT-1',
          mycover_request_id: null,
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
      result: {
        success: false,
        error: 'Insurance is already active for this item.',
        policyNumber: 'MC-ACT-1',
        itemId: 'item-1',
      },
    });
  });

  it('blocks claim on 23505 when another processing attempt owns the item', async () => {
    const { supabase } = makeClaimSupabase({
      insertError: { code: '23505', message: 'duplicate' },
      conflictRows: [
        {
          status: 'processing',
          mycover_policy_number: null,
          mycover_request_id: 'req-77',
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
      result: {
        success: false,
        status: 'processing',
        requestId: 'req-77',
        error:
          'Insurance activation or purchase is already in progress for this item.',
        itemId: 'item-1',
      },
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
});
