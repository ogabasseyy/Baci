import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { create } from 'zustand';
import type { CartState } from './cart-store-state';

const mockForwardSharedCartWrite = jest.fn(
  (_action: unknown) => null as Promise<void> | null
);

jest.mock('./shared-cart-writer', () => ({
  forwardSharedCartWrite: (action: unknown) =>
    mockForwardSharedCartWrite(action),
}));

jest.mock('./cart-assurance-config', () => ({
  nativeAssurancePolicy: () => ({
    smartCartProEnabled: true,
    merchantSlug: 'ogabassey',
    shippingInsuranceEnabled: true,
  }),
}));

import { createAssuranceActions } from './cart-store-assurance-actions';
import { createCartNegotiationActions } from './cart-store-negotiation-actions';

describe('createCartNegotiationActions assurance revalidation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockForwardSharedCartWrite.mockReturnValue(null);
  });

  function makeStore(items: CartState['items']) {
    return create<CartState>(
      (set, get) =>
        ({
          items,
          cartWideNegotiationActive: false,
          ...createCartNegotiationActions(set, get),
          ...createAssuranceActions(set),
        }) as CartState
    );
  }

  it('clears hasAssurance when applyNegotiatedPrice drops item below minimum eligibility', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 110_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 98_000);
    expect(store.getState().items[0]).toMatchObject({
      negotiatedPrice: 98_000,
      negotiationStatus: 'accepted',
      hasAssurance: false,
    });
  });

  it('preserves hasAssurance when negotiated price remains above minimum threshold', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 120_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 105_000);
    expect(store.getState().items[0]).toMatchObject({
      negotiatedPrice: 105_000,
      negotiationStatus: 'accepted',
      hasAssurance: true,
    });
  });

  it('clears hasAssurance when applyCartWideNegotiation drops a line below minimum', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 110_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyCartWideNegotiation(95_000);
    expect(store.getState().items[0]).toMatchObject({
      negotiatedPrice: 95_000,
      negotiationStatus: 'accepted',
      hasAssurance: false,
    });
  });

  it('clears assurancePendingSetting when single-item negotiation removes eligibility so later reconciliation stays opted out', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 110_000,
        quantity: 1,
        hasAssurance: false,
        assurancePendingSetting: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 98_000);
    expect(store.getState().items[0]?.hasAssurance).toBe(false);
    expect(store.getState().items[0]?.assurancePendingSetting).toBeUndefined();

    store.getState().reconcilePendingAssuranceLines(true);
    expect(store.getState().items[0]?.hasAssurance).toBe(false);
  });

  it('preserves assurancePendingSetting when negotiated price remains eligible', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 120_000,
        quantity: 1,
        hasAssurance: false,
        assurancePendingSetting: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 105_000);
    expect(store.getState().items[0]?.assurancePendingSetting).toBe(true);

    store.getState().reconcilePendingAssuranceLines(true);
    expect(store.getState().items[0]?.hasAssurance).toBe(true);
    expect(store.getState().items[0]?.assurancePendingSetting).toBeUndefined();
  });

  it('clears assurancePendingSetting when cart-wide negotiation drops a line below minimum eligibility', () => {
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 110_000,
        quantity: 1,
        hasAssurance: false,
        assurancePendingSetting: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyCartWideNegotiation(95_000);
    expect(store.getState().items[0]?.hasAssurance).toBe(false);
    expect(store.getState().items[0]?.assurancePendingSetting).toBeUndefined();

    store.getState().reconcilePendingAssuranceLines(true);
    expect(store.getState().items[0]?.hasAssurance).toBe(false);
  });

  it('forwards assurance removal after shared-cart single negotiation drops below minimum eligibility', () => {
    mockForwardSharedCartWrite.mockReturnValue(Promise.resolve());
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 100_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 98_000);

    expect(mockForwardSharedCartWrite).toHaveBeenNthCalledWith(1, {
      type: 'negotiate',
      id: 'line-1',
      price: 98_000,
    });
    expect(mockForwardSharedCartWrite).toHaveBeenNthCalledWith(2, {
      type: 'assurance',
      id: 'line-1',
      hasAssurance: false,
      expectedNegotiatedUnitPriceMinor: 9_800_000,
    });
  });

  it('forwards only negotiate when shared-cart negotiated price remains assurance-eligible', () => {
    mockForwardSharedCartWrite.mockReturnValue(Promise.resolve());
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 120_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyNegotiatedPrice('line-1', 105_000);

    expect(mockForwardSharedCartWrite).toHaveBeenCalledTimes(1);
    expect(mockForwardSharedCartWrite).toHaveBeenCalledWith({
      type: 'negotiate',
      id: 'line-1',
      price: 105_000,
    });
  });

  it('forwards lineAssuranceMeta on shared-cart group negotiation', () => {
    mockForwardSharedCartWrite.mockReturnValue(Promise.resolve());
    const store = makeStore([
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'macbook-air',
        name: 'MacBook Air M3',
        brand: 'Apple',
        category: 'Laptops',
        category_slug: 'laptops',
        price: 150_000,
        quantity: 1,
        hasAssurance: true,
      } as CartState['items'][number],
    ]);

    store.getState().applyCartWideNegotiation(80_000);

    expect(mockForwardSharedCartWrite).toHaveBeenCalledTimes(1);
    expect(mockForwardSharedCartWrite).toHaveBeenCalledWith({
      type: 'negotiate_group',
      total: 80_000,
      lineAssuranceMeta: {
        'line-1': {
          brand: 'Apple',
          category: 'Laptops',
          category_slug: 'laptops',
          name: 'MacBook Air M3',
        },
      },
    });
  });
});
