import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { create } from 'zustand';
import type { CartState } from './cart-store-state';

jest.mock('./shared-cart-writer', () => ({
  forwardSharedCartWrite: () => false,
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
});
