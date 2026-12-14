import { expect, it, vi } from 'vitest';
import type { SharedCartDisplayItem } from './cart-types';
import {
  createDelegatedCartActions,
  type PendingCartAdds,
} from './delegated-cart-actions';

function setup() {
  const cart: SharedCartDisplayItem[] = [
    {
      description: '',
      status: 'active',
      manage_stock: false,
      stock: 10,
      image: '',
      imageLarge: '',
      imageHint: '',
      brand: '',
      gtin: '',
      mpn: '',
      id: 'p',
      cartItemId: 'a',
      name: 'Phone',
      price: 100,
      quantity: 1,
      negotiatedPrice: 90,
    },
    {
      description: '',
      status: 'active',
      manage_stock: false,
      stock: 10,
      image: '',
      imageLarge: '',
      imageHint: '',
      brand: '',
      gtin: '',
      mpn: '',
      id: 'q',
      cartItemId: 'b',
      name: 'Case',
      price: 50,
      quantity: 2,
      negotiatedPrice: 40,
    },
  ];
  const calls: string[] = [];
  const shared = {
    cart,
    repriceLine: vi.fn((line: SharedCartDisplayItem) => {
      calls.push(`reprice:${line.cartItemId}`);
    }),
    updateQuantity: vi.fn(() => {
      calls.push('quantity');
    }),
    removeFromCart: vi.fn(() => {
      calls.push('remove');
    }),
    addToCart: vi.fn((_product: unknown, quantity = 1) => quantity),
    clearCart: vi.fn(),
    toggleAssurance: vi.fn((cartItemId: string) => {
      calls.push(`assurance:${cartItemId}`);
    }),
  };
  const active = { current: true };
  const setActive = vi.fn((value: boolean) => {
    active.current = value;
  });
  return {
    shared,
    calls,
    active,
    setActive,
    actions: createDelegatedCartActions(shared, active, setActive),
  };
}
it('queues quantity changes before group reprices and preserves the clamped quantity', () => {
  const s = setup();
  s.actions.updateQuantity('a', 3.9);
  expect(s.calls).toEqual(['quantity', 'reprice:a', 'reprice:b']);
  expect(s.shared.repriceLine.mock.calls[0][0].quantity).toBe(3);
  expect(s.active.current).toBe(false);
});
it('excludes the removed target from reprices so its server line remains live for removal', () => {
  const s = setup();
  s.actions.removeFromCart('a');
  expect(s.calls).toEqual(['reprice:b', 'remove']);
});
it('replaces a group deal with an individual price only after clearing other negotiated lines', () => {
  const s = setup();
  s.actions.applyNegotiatedPrice('a', 85);
  expect(s.calls).toEqual(['reprice:b', 'reprice:a']);
  expect(s.shared.repriceLine).toHaveBeenLastCalledWith(s.shared.cart[0], 85);
});
it('keeps the group deal when the matching line is already at the quantity cap', () => {
  const s = setup();
  s.shared.cart.push({
    ...s.shared.cart[0],
    id: 'capped',
    cartItemId: 'c',
    quantity: 10,
    negotiatedPrice: undefined,
    negotiationStatus: undefined,
  });
  const accepted = s.actions.addToCart(
    { id: 'capped', manage_stock: false, stock: 10 } as never,
    1
  );
  expect(accepted).toBe(0);
  expect(s.shared.addToCart).not.toHaveBeenCalled();
  expect(s.shared.repriceLine).not.toHaveBeenCalled();
  expect(s.active.current).toBe(true);
});
it('still voids the group deal for an add below the cap', () => {
  const s = setup();
  s.actions.addToCart(
    { id: 'new', manage_stock: false, stock: 10 } as never,
    1
  );
  expect(s.shared.addToCart).toHaveBeenCalledOnce();
  expect(s.calls).toEqual(['reprice:a', 'reprice:b']);
  expect(s.active.current).toBe(false);
});
it('keeps the group deal when its own negotiated line is at the cap after the void', () => {
  const s = setup();
  s.shared.cart[0].quantity = 10;
  const accepted = s.actions.addToCart(
    { id: 'p', manage_stock: false, stock: 10 } as never,
    1
  );
  expect(accepted).toBe(0);
  expect(s.shared.addToCart).not.toHaveBeenCalled();
  expect(s.shared.repriceLine).not.toHaveBeenCalled();
  expect(s.active.current).toBe(true);
});
it('forwards only the post-void headroom for a partially capped negotiated line', () => {
  const s = setup();
  s.shared.cart[0].quantity = 9;
  const accepted = s.actions.addToCart(
    { id: 'p', manage_stock: false, stock: 10 } as never,
    2
  );
  // Regression: the provider tracks this return, so it must be the
  // clamped quantity (1), not the requested 2.
  expect(accepted).toBe(1);
  expect(s.shared.addToCart).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'p' }),
    1,
    undefined
  );
  expect(s.calls).toEqual(['reprice:a', 'reprice:b']);
});
it('routes clearing to canonical state and clears the local group flag', () => {
  const s = setup();
  s.actions.clearCart();
  expect(s.shared.clearCart).toHaveBeenCalledOnce();
  expect(s.active.current).toBe(false);
});

it('refuses an add that only a sibling tab’s preview has room for', () => {
  const s = setup();
  s.active.current = false;
  const capped = {
    ...s.shared.cart[0],
    id: 'capped',
    cartItemId: 'c',
    quantity: 10,
    negotiatedPrice: undefined,
    negotiationStatus: undefined,
  } as SharedCartDisplayItem;
  // The shopper sees the sibling's unconfirmed reduction to one unit, but
  // this tab's own line is still at the cap.
  const actions = createDelegatedCartActions(
    {
      ...s.shared,
      cart: [{ ...capped, quantity: 1 }],
      ownCart: [capped],
    },
    s.active,
    s.setActive
  );
  const accepted = actions.addToCart(
    { id: 'capped', manage_stock: false, stock: 10 } as never,
    1
  );
  expect(accepted).toBe(0);
  expect(s.shared.addToCart).not.toHaveBeenCalled();
});
it('disables Assurance on delegated single-item and cart-wide negotiations when price drops below minimum', () => {
  const s = setup();
  s.active.current = false;
  s.shared.cart[0] = {
    ...s.shared.cart[0],
    name: 'iPhone 15',
    price: 120_000,
    negotiatedPrice: undefined,
    hasAssurance: true,
  };
  s.shared.cart[1] = {
    ...s.shared.cart[1],
    name: 'MacBook Case',
    price: 30_000,
    quantity: 1,
    negotiatedPrice: undefined,
    hasAssurance: false,
  };

  s.actions.applyNegotiatedPrice('a', 105_000);
  expect(s.shared.toggleAssurance).not.toHaveBeenCalled();

  s.actions.applyNegotiatedPrice('a', 95_000);
  expect(s.shared.toggleAssurance).toHaveBeenCalledTimes(1);
  expect(s.shared.toggleAssurance).toHaveBeenCalledWith('a');

  vi.clearAllMocks();
  s.calls.length = 0;
  s.actions.applyCartWideNegotiation(110_000);
  // Proportionally drops 120k + 30k = 150k -> 110k (88k on phone < 100k minimum)
  expect(s.shared.toggleAssurance).toHaveBeenCalledTimes(1);
  expect(s.shared.toggleAssurance).toHaveBeenCalledWith('a');
});
it('accounts for verified SKU adds before the shared display updates', () => {
  const { actions, shared } = setup();
  const product = {
    ...shared.cart[0],
    id: 'phone-new',
    price: 250,
    manage_stock: true,
    stock: 1,
  };
  const options = { variantId: 'sku', verifiedVariant: true };
  expect(actions.addToCart(product, 1, options)).toBe(1);
  expect(actions.addToCart(product, 1, options)).toBe(0);
  expect(shared.addToCart).toHaveBeenCalledTimes(1);
});
it('refuses a changed image or price before dispatching a shared add', () => {
  const { actions, shared } = setup();
  const line = shared.cart[0];
  line.variantId = 'sku';
  const options = { variantId: 'sku', verifiedVariant: true };
  expect(
    actions.addToCart({ ...line, price: line.price + 1 }, 1, options)
  ).toBe(0);
  expect(actions.addToCart({ ...line, image: 'changed' }, 1, options)).toBe(0);
  expect(shared.addToCart).not.toHaveBeenCalled();
});

it('retains a queued add across provider renders until this tab publishes the optimistic lines', () => {
  const { shared, active, setActive } = setup();
  const pending: PendingCartAdds = new WeakMap();
  const render = () =>
    createDelegatedCartActions({ ...shared }, active, setActive, pending);
  const product = {
    ...shared.cart[0],
    id: 'phone',
    manage_stock: true,
    stock: 2,
  };
  const options = { variantId: 'sku', verifiedVariant: true };
  expect(render().addToCart(product, 2, options)).toBe(2);
  expect(render().addToCart(product, 1, options)).toBe(0);
  shared.cart = [{ ...product, variantId: 'sku', quantity: 1 }];
  expect(render().addToCart(product, 1, options)).toBe(1);
  expect(render().addToCart(product, 1, options)).toBe(0);
  expect(shared.addToCart).toHaveBeenCalledTimes(2);
});
it('reserves only the quantity actually enqueued and lets rejected commands retry', () => {
  const { actions, shared } = setup();
  const product = {
    ...shared.cart[0],
    id: 'phone',
    manage_stock: true,
    stock: 2,
  };
  const options = { variantId: 'sku', verifiedVariant: true };
  shared.addToCart
    .mockReturnValueOnce(0)
    .mockImplementationOnce(() => {
      throw new Error('queue unavailable');
    })
    .mockReturnValueOnce(1)
    .mockReturnValueOnce(1);
  expect(actions.addToCart(product, 2, options)).toBe(0);
  expect(() => actions.addToCart(product, 2, options)).toThrow(
    'queue unavailable'
  );
  expect(actions.addToCart(product, 2, options)).toBe(1);
  expect(actions.addToCart(product, 1, options)).toBe(1);
  expect(actions.addToCart(product, 1, options)).toBe(0);
  expect(shared.addToCart).toHaveBeenCalledTimes(4);
});
