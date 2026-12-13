import { beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../lib/storage', () => ({
  syncStorage: {
    getItem: jest.fn(() => null),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

import { useCartStore } from './cart-store';
import type { CartItem } from './cart-store.types';
import {
  applyReprice,
  formatPrice,
  selectCartQuantities,
} from './cart-store-selectors';

function cartItem(id: string, productId: string, quantity: number): CartItem {
  return {
    id,
    product_id: productId,
    slug: productId,
    name: productId,
    price: 1000,
    quantity,
  };
}

describe('selectCartQuantities', () => {
  it('shows kobo without adding decimal digits to whole naira prices', () => {
    expect(formatPrice(470000)).toBe('₦470,000');
    expect(formatPrice(470000.05)).toBe('₦470,000.05');
  });

  beforeEach(() => {
    useCartStore.setState({ items: [], isLoading: false, lineSequence: 0 });
  });

  it('sums quantities per product across cart lines', () => {
    useCartStore.setState({
      items: [
        cartItem('line-1', 'p1', 2),
        cartItem('line-2', 'p1', 3),
        cartItem('line-3', 'p2', 1),
      ],
      isLoading: false,
      lineSequence: 3,
    });

    const counts = selectCartQuantities(useCartStore.getState());

    expect(counts.get('p1')).toBe(5);
    expect(counts.get('p2')).toBe(1);
    expect(counts.get('p3') ?? 0).toBe(0);
  });

  it('memoizes the map until items change', () => {
    useCartStore.setState({
      items: [cartItem('line-1', 'p1', 1)],
      isLoading: false,
      lineSequence: 1,
    });
    const first = selectCartQuantities(useCartStore.getState());

    expect(selectCartQuantities(useCartStore.getState())).toBe(first);

    useCartStore.setState({
      items: [cartItem('line-1', 'p1', 1), cartItem('line-2', 'p2', 1)],
      isLoading: false,
      lineSequence: 2,
    });

    expect(selectCartQuantities(useCartStore.getState())).not.toBe(first);
  });
});

describe('applyReprice', () => {
  function offerLine(overrides: Partial<CartItem> = {}): CartItem {
    return {
      id: 'line-1',
      product_id: 'p1',
      slug: 'p1',
      name: 'p1',
      price: 1000,
      quantity: 1,
      condition: 'Used',
      variant_attributes: { condition: 'Used', storage: '256GB' },
      ...overrides,
    };
  }

  it('stores the raw live condition code, matching the add path', () => {
    const { items } = applyReprice(
      {
        items: [offerLine()],
        cartWideNegotiationActive: false,
      },
      {},
      { 'line-1': 'open_box' }
    );
    // Raw code in, raw code out (display formatting happens at render);
    // formatting here would corrupt the code basis and contradict the
    // pinned cart-store reprice contract.
    expect(items[0].condition).toBe('open_box');
    expect(items[0].variant_attributes).toEqual({
      condition: 'Used',
      storage: '256GB',
    });
  });

  it('leaves variant attributes alone on a condition refresh', () => {
    const { items } = applyReprice(
      {
        items: [offerLine({ variant_attributes: { storage: '256GB' } })],
        cartWideNegotiationActive: false,
      },
      {},
      { 'line-1': 'open_box' }
    );
    expect(items[0].condition).toBe('open_box');
    expect(items[0].variant_attributes).toEqual({ storage: '256GB' });
  });

  it('returns the same item when nothing drifted', () => {
    const line = offerLine();
    const { items } = applyReprice(
      { items: [line], cartWideNegotiationActive: false },
      {},
      {}
    );
    expect(items[0]).toBe(line);
  });

  it('adopts an exact offer id and clears the negotiation even without a price drift', () => {
    const line = offerLine({
      offer_id: undefined,
      price: 310000,
      negotiatedPrice: 300000,
      negotiationStatus: 'accepted',
    });
    const { items } = applyReprice(
      { items: [line], cartWideNegotiationActive: false },
      { 'line-1': 310000 },
      {},
      { 'line-1': 'offer-1' }
    );
    expect(items[0].offer_id).toBe('offer-1');
    expect(items[0].negotiatedPrice).toBeUndefined();
    expect(items[0].negotiationStatus).toBeUndefined();
  });

  it('ignores an adopted id identical to the stored one', () => {
    const line = offerLine({ offer_id: 'offer-1' });
    const { items } = applyReprice(
      { items: [line], cartWideNegotiationActive: false },
      {},
      {},
      { 'line-1': 'offer-1' }
    );
    expect(items[0]).toBe(line);
  });
});
