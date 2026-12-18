import { describe, expect, it } from 'vitest';
import {
  calculateCartItemAssuranceCost,
  calculateCartTotalWithAssurance,
  selectCartItemAssurancePlan,
  toggleCartItemAssurance,
} from '@/hooks/cart/cart-assurance';
import type { CartItem } from '@/hooks/cart/cart-types';

function makeItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    cartItemId: 'item-1',
    id: 'prod-1',
    name: 'iPhone 15',
    price: 500_000,
    quantity: 1,
    slug: 'iphone-15',
    status: 'active',
    manage_stock: true,
    stock: 5,
    description: '',
    merchant_id: 'merch-1',
    image: '',
    imageLarge: '',
    imageHint: '',
    brand: 'Apple',
    gtin: '',
    mpn: '',
    images: [],
    category_id: 'cat-1',
    sku: 'SKU-1',
    ...overrides,
  } as CartItem;
}

describe('cart-assurance helpers', () => {
  it('toggles hasAssurance only on the matching cart item', () => {
    const items = [
      makeItem({ cartItemId: 'a', hasAssurance: false }),
      makeItem({ cartItemId: 'b', hasAssurance: true }),
    ];

    const toggled = toggleCartItemAssurance(items, 'a');
    expect(toggled[0].hasAssurance).toBe(true);
    expect(toggled[1].hasAssurance).toBe(true);
  });

  it('selects an assurance plan and enables assurance only for the matching cart item', () => {
    const items = [
      makeItem({ cartItemId: 'a', hasAssurance: false }),
      makeItem({ cartItemId: 'b', hasAssurance: false }),
    ];

    const updated = selectCartItemAssurancePlan(items, 'a', 'flexiguard');
    expect(updated[0]).toMatchObject({
      hasAssurance: true,
      assurancePlanId: 'flexiguard',
    });
    expect(updated[1]).toMatchObject({ hasAssurance: false });
    expect(updated[1].assurancePlanId).toBeUndefined();
  });

  it('calculates fixed-tier plan fees and falls back to item/default rate without planId', () => {
    const fixedPlanItem = makeItem({
      hasAssurance: true,
      assurancePlanId: 'primeprotect_plus',
    });
    expect(
      calculateCartItemAssuranceCost(fixedPlanItem, 800_000, 1, 0.05)
    ).toBe(30_000);

    const legacyItem = makeItem({ hasAssurance: true, assuranceRate: 0.06 });
    expect(calculateCartItemAssuranceCost(legacyItem, 100_000, 2, 0.05)).toBe(
      12_000
    );

    const uninsuredItem = makeItem({ hasAssurance: false });
    expect(
      calculateCartItemAssuranceCost(uninsuredItem, 100_000, 1, 0.05)
    ).toBe(0);
  });

  it('sums cart totals using negotiated prices, assurance fees, and NaN guards', () => {
    const cart = [
      makeItem({
        cartItemId: 'a',
        price: 500_000,
        negotiatedPrice: 450_000,
        quantity: 1,
        hasAssurance: true,
        assurancePlanId: 'primeprotect',
      }),
      makeItem({
        cartItemId: 'b',
        price: Number.NaN,
        quantity: 2,
      }),
    ];

    // 450,000 + 16,000 (PrimeProtect fixed fee) + 0
    expect(calculateCartTotalWithAssurance(cart, 0.05)).toBe(466_000);
  });
});
