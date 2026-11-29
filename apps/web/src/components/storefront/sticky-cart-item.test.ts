import { describe, expect, it } from 'vitest';
import type { CartItem } from '@/hooks/cart/cart-types';
import type { Product } from '@/lib/products';
import { findStickyCartItem } from './sticky-cart-item';

const product = { id: 'p1', condition: 'new' } as Product;

describe('findStickyCartItem', () => {
  it('matches exact offer rows when selectedOfferId is set and ignores offers on base lookups', () => {
    const offerRow = {
      id: 'p1',
      offerId: 'offer-used',
      condition: 'used',
    } as CartItem;
    const baseRow = { id: 'p1', condition: 'new' } as CartItem;

    expect(
      findStickyCartItem({
        cart: [baseRow, offerRow],
        product,
        selectedCondition: 'used',
        selectedOfferId: 'offer-used',
      })
    ).toBe(offerRow);

    expect(
      findStickyCartItem({
        cart: [offerRow],
        product,
        selectedCondition: 'used',
      })
    ).toBeUndefined();
  });
});
