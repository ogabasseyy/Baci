import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { createMyCoverClient, MyCoverPolicy } from '@/lib/mycover';
import { resumeExistingMerchantPurchase } from './insurance-merchant-resume';
import type { BaseMerchantPolicyRow } from './insurance-purchase-persistence';

const mockPollRequest = vi.fn();
const mockPersistActive = vi.fn();
const mockMarkFailed = vi.fn();

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('./insurance-activation-provider', () => ({
  pollRequestOnceOrTwice: (...args: unknown[]) => mockPollRequest(...args),
}));

vi.mock('./insurance-purchase-persistence', () => ({
  persistActiveMerchantPolicy: (...args: unknown[]) =>
    mockPersistActive(...args),
  markMerchantClaimFailed: (...args: unknown[]) => mockMarkFailed(...args),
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

describe('resumeExistingMerchantPurchase', () => {
  const supabase = {} as SupabaseClient;
  const myCover = {} as NonNullable<ReturnType<typeof createMyCoverClient>>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists an active policy when polling completes', async () => {
    mockPollRequest.mockResolvedValueOnce({
      state: 'completed',
      policy: issuedPolicy,
    });
    mockPersistActive.mockResolvedValueOnce({
      success: true,
      policyNumber: 'MC-POL-100',
      itemId: 'item-1',
    });

    const res = await resumeExistingMerchantPurchase({
      supabase,
      myCover,
      basePolicyRow,
      existingReferenceId: 'baci-merch-prev',
      requestId: 'req-1',
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toEqual({
      success: true,
      policyNumber: 'MC-POL-100',
      itemId: 'item-1',
    });
  });

  it('marks claim failed when polling reports failure and returns processing on poll error', async () => {
    mockPollRequest.mockResolvedValueOnce({
      state: 'failed',
      reason: 'Declined',
    });

    expect(
      await resumeExistingMerchantPurchase({
        supabase,
        myCover,
        basePolicyRow,
        existingReferenceId: 'baci-merch-prev',
        requestId: 'req-1',
        orderId: 'order-1',
        itemId: 'item-1',
      })
    ).toEqual({ success: false, error: 'Declined', itemId: 'item-1' });
    expect(mockMarkFailed).toHaveBeenCalledWith({
      supabase,
      referenceId: 'baci-merch-prev',
      orderId: 'order-1',
      merchantId: 'merch-1',
      errorMessage: 'Declined',
    });

    mockPollRequest.mockRejectedValueOnce(new Error('network timeout'));
    expect(
      await resumeExistingMerchantPurchase({
        supabase,
        myCover,
        basePolicyRow,
        existingReferenceId: 'baci-merch-prev',
        requestId: 'req-1',
        orderId: 'order-1',
        itemId: 'item-1',
      })
    ).toMatchObject({
      success: false,
      status: 'processing',
      requestId: 'req-1',
      itemId: 'item-1',
    });
  });
});
