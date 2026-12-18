import { describe, expect, it } from 'vitest';
import {
  hasCompletePayOnDeliveryClassification,
  normalizePayOnDeliveryCheckoutGroup,
  partitionCartByPayOnDelivery,
  selectCheckoutGroupItems,
} from './cart-groups';

const TECNO_ID = '00000000-0000-4000-8000-000000000001';
const CHARGER_ID = '00000000-0000-4000-8000-000000000002';
const IPHONE_ID = '00000000-0000-4000-8000-000000000003';

describe('cart-groups', () => {
  const mixedCart = [
    { id: TECNO_ID, name: 'Tecno Camon 30' },
    { product_id: IPHONE_ID, name: 'iPhone 16 Pro Max' },
    { productId: CHARGER_ID, name: 'Fast Charger' },
  ];

  const eligibility = {
    [TECNO_ID]: true,
    [CHARGER_ID]: true,
    [IPHONE_ID]: false,
  };

  it('normalizes checkout group params safely', () => {
    expect(normalizePayOnDeliveryCheckoutGroup('pod')).toBe('pod');
    expect(normalizePayOnDeliveryCheckoutGroup(' PREPAID ')).toBe('prepaid');
    expect(normalizePayOnDeliveryCheckoutGroup('all')).toBe('all');
    expect(normalizePayOnDeliveryCheckoutGroup('other')).toBe('all');
    expect(normalizePayOnDeliveryCheckoutGroup(undefined)).toBe('all');
  });

  it('splits mixed carts into POD and prepaid groups', () => {
    const result = partitionCartByPayOnDelivery(mixedCart, eligibility, true);
    expect(result.mode).toBe('split');
    expect(result.podItems.map((item) => item.name)).toEqual([
      'Tecno Camon 30',
      'Fast Charger',
    ]);
    expect(result.prepaidItems.map((item) => item.name)).toEqual([
      'iPhone 16 Pro Max',
    ]);
  });

  it('stays single mode when all items are POD-eligible or all are online-only', () => {
    const allPod = partitionCartByPayOnDelivery(
      [mixedCart[0], mixedCart[2]],
      eligibility,
      true
    );
    expect(allPod.mode).toBe('single');
    expect(allPod.podItems).toHaveLength(2);
    expect(allPod.prepaidItems).toHaveLength(0);

    const allPrepaid = partitionCartByPayOnDelivery(
      [mixedCart[1]],
      eligibility,
      true
    );
    expect(allPrepaid.mode).toBe('single');
    expect(allPrepaid.podItems).toHaveLength(0);
    expect(allPrepaid.prepaidItems).toHaveLength(1);
  });

  it('stays single mode when POD is disabled or eligibility map is missing', () => {
    const disabled = partitionCartByPayOnDelivery(
      mixedCart,
      eligibility,
      false
    );
    expect(disabled.mode).toBe('single');
    expect(disabled.prepaidItems).toHaveLength(3);

    const unloaded = partitionCartByPayOnDelivery(mixedCart, null, true);
    expect(unloaded.mode).toBe('single');
    expect(unloaded.prepaidItems).toHaveLength(3);
  });

  it('fails closed to single mode when any cart item is absent from itemEligibility', () => {
    const incomplete = partitionCartByPayOnDelivery(
      mixedCart,
      { [TECNO_ID]: true, [CHARGER_ID]: true },
      true
    );
    expect(incomplete.mode).toBe('single');
    expect(incomplete.podItems).toHaveLength(0);
    expect(incomplete.prepaidItems).toHaveLength(3);
  });

  it('selects only the items for the requested checkout group', () => {
    expect(
      selectCheckoutGroupItems(mixedCart, 'pod', eligibility, true).map(
        (i) => i.name
      )
    ).toEqual(['Tecno Camon 30', 'Fast Charger']);

    expect(
      selectCheckoutGroupItems(mixedCart, 'prepaid', eligibility, true).map(
        (i) => i.name
      )
    ).toEqual(['iPhone 16 Pro Max']);

    expect(
      selectCheckoutGroupItems(mixedCart, 'all', eligibility, true)
    ).toHaveLength(3);
  });

  it('requires complete itemEligibility and non-unavailable reasonCode for scoped classification', () => {
    expect(
      hasCompletePayOnDeliveryClassification(mixedCart, {
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        itemEligibility: eligibility,
      })
    ).toBe(true);
    expect(
      hasCompletePayOnDeliveryClassification(mixedCart, {
        reasonCode: 'POD_CONFIGURATION_UNAVAILABLE',
        itemEligibility: eligibility,
      })
    ).toBe(false);
    expect(
      hasCompletePayOnDeliveryClassification(mixedCart, {
        reasonCode: 'POD_CONFIGURATION_UNAVAILABLE',
        itemEligibility: {},
      })
    ).toBe(false);
    expect(
      hasCompletePayOnDeliveryClassification(mixedCart, {
        reasonCode: null,
        itemEligibility: { [TECNO_ID]: true, [CHARGER_ID]: true },
      })
    ).toBe(false);
    expect(
      hasCompletePayOnDeliveryClassification([], {
        itemEligibility: eligibility,
      })
    ).toBe(false);
    expect(
      hasCompletePayOnDeliveryClassification(
        [{ product_id: 123 as unknown as string }],
        { itemEligibility: eligibility }
      )
    ).toBe(false);
  });
});
