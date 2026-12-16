import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from './cart-types';
import { useStorefrontCartNegotiationHandlers } from './use-storefront-cart-negotiation-handlers';

const cart = [
  { cartItemId: 'line-1', id: 'prod-1', price: 100, quantity: 2 },
] as CartItem[];

function setup(overrides: Record<string, unknown> = {}) {
  const setCart = vi.fn();
  const delegatedActions = {
    applyCartWideNegotiation: vi.fn(),
    applyNegotiatedPrice: vi.fn(),
    clearNegotiatedPrice: vi.fn(),
    toggleAssurance: vi.fn(),
  };
  const { result } = renderHook(() =>
    useStorefrontCartNegotiationHandlers({
      cart,
      cartWideNegotiationActiveRef: { current: false },
      delegated: false,
      delegatedActions,
      enableSmartCartPro: true,
      setCart,
      setCartWideNegotiationActive: vi.fn(),
      setShowUpsell: vi.fn(),
      ...overrides,
    } as never)
  );
  return { result, setCart, delegatedActions };
}

describe('useStorefrontCartNegotiationHandlers', () => {
  it('applies a negotiated price to the matching legacy line', () => {
    const { result, setCart } = setup();
    result.current.applyNegotiatedPrice('line-1', 80);
    const updater = setCart.mock.calls[0][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(updater(cart)[0]).toMatchObject({
      negotiatedPrice: 80,
      negotiationStatus: 'accepted',
    });
  });

  it('distributes a cart-wide negotiation proportionally', () => {
    const { result, setCart } = setup();
    result.current.applyCartWideNegotiation(100);
    const updater = setCart.mock.calls[0][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(updater(cart)[0]).toMatchObject({ negotiatedPrice: 50 });
  });

  it('does nothing without Smart Cart Pro', () => {
    const { result, setCart, delegatedActions } = setup({
      enableSmartCartPro: false,
    });
    result.current.applyNegotiatedPrice('line-1', 80);
    result.current.toggleAssurance('line-1');
    expect(setCart).not.toHaveBeenCalled();
    expect(delegatedActions.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it('delegates negotiation actions when delegated', () => {
    const { result, delegatedActions } = setup({ delegated: true });
    result.current.applyNegotiatedPrice('line-1', 80);
    result.current.toggleAssurance('line-1');
    expect(delegatedActions.applyNegotiatedPrice).toHaveBeenCalledWith(
      'line-1',
      80
    );
    expect(delegatedActions.toggleAssurance).toHaveBeenCalledWith('line-1');
  });

  it('clears hasAssurance when accepted negotiation drops price below minimum', () => {
    const assuredPhone = [
      {
        cartItemId: 'line-1',
        id: 'prod-1',
        name: 'iPhone 15',
        price: 110_000,
        quantity: 1,
        hasAssurance: true,
      },
    ] as CartItem[];
    const { result, setCart } = setup({ cart: assuredPhone });

    result.current.applyNegotiatedPrice('line-1', 98_000);
    const updater = setCart.mock.calls[0][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(updater(assuredPhone)[0]).toMatchObject({
      negotiatedPrice: 98_000,
      hasAssurance: false,
    });

    result.current.applyCartWideNegotiation(95_000);
    const wideUpdater = setCart.mock.calls[1][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(wideUpdater(assuredPhone)[0]).toMatchObject({
      negotiatedPrice: 95_000,
      hasAssurance: false,
    });

    result.current.applyNegotiatedPrice('line-1', 105_000);
    const eligibleUpdater = setCart.mock.calls[2][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(eligibleUpdater(assuredPhone)[0]).toMatchObject({
      negotiatedPrice: 105_000,
      hasAssurance: true,
    });
  });

  it('updates local cart in selectAssurancePlan and ignores delegated shared carts', () => {
    const eligibleCart = [
      {
        cartItemId: 'line-1',
        id: 'prod-1',
        name: 'iPhone 16 Pro Max',
        price: 1_800_000,
        quantity: 1,
        hasAssurance: false,
      },
    ] as CartItem[];

    const local = setup({ cart: eligibleCart });
    local.result.current.selectAssurancePlan('line-1', 'primeprotect_plus');
    const updater = local.setCart.mock.calls[0][0] as (
      prev: CartItem[]
    ) => CartItem[];
    expect(updater(eligibleCart)[0]).toMatchObject({
      hasAssurance: true,
      assurancePlanId: 'primeprotect_plus',
    });

    const delegated = setup({ cart: eligibleCart, delegated: true });
    delegated.result.current.selectAssurancePlan('line-1', 'primeprotect_plus');
    expect(delegated.setCart).not.toHaveBeenCalled();
    expect(delegated.delegatedActions.toggleAssurance).not.toHaveBeenCalled();
  });
});
