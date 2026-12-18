import { describe, expect, it } from 'vitest';
import {
  buildPayOnDeliveryEligibilityRequest,
  resolvePayOnDeliveryEligibilityState,
} from './eligibility-request';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const PRODUCT_A = '00000000-0000-4000-8000-000000000010';
const PRODUCT_B = '00000000-0000-4000-8000-000000000011';
const VARIANT_ID = '00000000-0000-4000-8000-000000000020';
const OFFER_ID = '00000000-0000-4000-8000-000000000030';

describe('pay-on-delivery eligibility request and state resolution', () => {
  it('normalizes valid UUID items, strips pending/rejected negotiations, and filters non-UUID items', () => {
    const built = buildPayOnDeliveryEligibilityRequest({
      merchantId: MERCHANT_ID.toUpperCase(),
      merchantSlug: ' ogabassey ',
      podMasterEnabled: true,
      currency: ' ngn ',
      discountAmount: 5000,
      items: [
        {
          productId: PRODUCT_A.toUpperCase(),
          variantId: VARIANT_ID.toUpperCase(),
          offerId: OFFER_ID.toUpperCase(),
          condition: ' used ',
          quantity: 2.9,
          price: 150000,
          negotiatedPrice: 120000,
          negotiationStatus: 'pending',
        },
        {
          productId: PRODUCT_B,
          variantId: 'not-a-uuid',
          offerId: 'not-a-uuid',
          condition: '   ',
          quantity: 0,
          price: 90000,
          negotiatedPrice: 80000,
          negotiationStatus: 'accepted',
        },
        {
          productId: 'legacy-non-uuid',
          quantity: 1,
          price: 5000,
        },
      ],
    });

    expect(built.hasEvaluableItems).toBe(true);
    expect(built.normalizedItems).toEqual([
      {
        productId: PRODUCT_A,
        variantId: VARIANT_ID,
        offerId: OFFER_ID,
        condition: 'used',
        quantity: 2,
        negotiatedPrice: null,
      },
      {
        productId: PRODUCT_B,
        variantId: null,
        quantity: 1,
        negotiatedPrice: 80000,
      },
    ]);

    const parsedBody = JSON.parse(built.requestBody);
    expect(parsedBody).toEqual({
      merchantId: MERCHANT_ID,
      merchantSlug: 'ogabassey',
      currency: 'NGN',
      discountAmount: 5000,
      items: built.normalizedItems,
    });
    expect(built.requestKey).toBe(`${built.requestBody}|150000,90000,5000`);
  });

  it('changes requestKey when catalog price changes in place while keeping requestBody free of client prices', () => {
    const before = buildPayOnDeliveryEligibilityRequest({
      merchantId: MERCHANT_ID,
      podMasterEnabled: true,
      currency: 'NGN',
      items: [{ productId: PRODUCT_A, quantity: 1, price: 200000 }],
    });
    const after = buildPayOnDeliveryEligibilityRequest({
      merchantId: MERCHANT_ID,
      podMasterEnabled: true,
      currency: 'NGN',
      items: [{ productId: PRODUCT_A, quantity: 1, price: 100000 }],
    });

    expect(after.requestBody).toBe(before.requestBody);
    expect(after.requestKey).not.toBe(before.requestKey);
  });

  it('returns empty requestBody/requestKey when POD is disabled or merchant/items are unavailable', () => {
    const disabled = buildPayOnDeliveryEligibilityRequest({
      merchantId: MERCHANT_ID,
      podMasterEnabled: false,
      items: [{ productId: PRODUCT_A, quantity: 1 }],
    });
    expect(disabled.requestBody).toBe('');
    expect(disabled.requestKey).toBe('');

    const missingMerchant = buildPayOnDeliveryEligibilityRequest({
      merchantId: 'not-a-uuid',
      merchantSlug: '',
      podMasterEnabled: true,
      items: [{ productId: PRODUCT_A, quantity: 1 }],
    });
    expect(missingMerchant.requestBody).toBe('');
    expect(missingMerchant.requestKey).toBe('');
  });

  it('synchronously invalidates stale cached results when requestKey advances and partitions matching results', () => {
    const items = [{ id: PRODUCT_A }, { id: PRODUCT_B }];
    const stale = resolvePayOnDeliveryEligibilityState({
      items,
      podMasterEnabled: true,
      requestKey: 'req-2',
      hasEvaluableItems: true,
      resultState: {
        key: 'req-1',
        eligibility: {
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [PRODUCT_A]: true, [PRODUCT_B]: true },
          podGroupSummary: null,
        },
        failed: false,
      },
    });
    expect(stale.loading).toBe(true);
    expect(stale.eligibility).toBeNull();
    expect(stale.partitioned.mode).toBe('single');

    const fresh = resolvePayOnDeliveryEligibilityState({
      items,
      podMasterEnabled: true,
      requestKey: 'req-2',
      hasEvaluableItems: true,
      resultState: {
        key: 'req-2',
        eligibility: {
          eligible: false,
          reasonCode: 'POD_CART_ITEM_INELIGIBLE',
          ineligibleProductIds: [PRODUCT_B],
          itemEligibility: { [PRODUCT_A]: true, [PRODUCT_B]: false },
          podGroupSummary: null,
        },
        failed: false,
      },
    });
    expect(fresh.loading).toBe(false);
    expect(fresh.failed).toBe(false);
    expect(fresh.partitioned.mode).toBe('split');
    expect(fresh.partitioned.podItems.map((i) => i.id)).toEqual([PRODUCT_A]);
    expect(fresh.partitioned.prepaidItems.map((i) => i.id)).toEqual([
      PRODUCT_B,
    ]);
  });
});
