import { describe, expect, it, vi } from 'vitest';
import { applySantaCartPrice } from './apply-santa-cart-price';

const offer = { productId: 'p-1', grantedPrice: 98000, cartVersion: 13 };
const line = { id: 'p-1', cartItemId: 'line-1', price: 100000, quantity: 1 };

function state(version: number, cart: object[] = [line]) {
  return {
    cart,
    sharedCartRef: { cartId: 'c-1', version },
    applyNegotiatedPrice: vi.fn(),
  };
}

function run(
  states: ReturnType<typeof state>[],
  overrides: Partial<Parameters<typeof applySantaCartPrice>[0]> = {}
) {
  let reads = 0;
  return applySantaCartPrice({
    offer,
    getCartState: () => states[Math.min(reads++, states.length - 1)] as never,
    isCurrent: () => true,
    wait: async () => undefined,
    ...overrides,
  });
}

describe('applySantaCartPrice', () => {
  it('applies Santa’s price to the added line with the cart’s bargain feature', async () => {
    const current = state(13);

    expect(await run([current])).toBe('applied');
    expect(current.applyNegotiatedPrice).toHaveBeenCalledWith('line-1', 98000);
  });

  it('waits for the saved cart that contains the add', async () => {
    // The page still shows the cart from before the add: one unit, which the
    // add turns into two. Pricing it now would discount the saved unit.
    const stale = state(12);
    const fresh = state(13, [{ ...line, quantity: 2 }]);

    expect(await run([stale, stale, fresh])).toBe('skipped');
    expect(stale.applyNegotiatedPrice).not.toHaveBeenCalled();
    expect(fresh.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it.each([
    ['the item was already in the cart', [{ ...line, quantity: 2 }]],
    ['two lines hold the product', [line, { ...line, cartItemId: 'line-2' }]],
    [
      'the line already has a bargained price',
      [{ ...line, negotiatedPrice: 99000 }],
    ],
    ['the line is missing', []],
    ['the price is below the 2% limit', [{ ...line, price: 110000 }]],
    ['the price is no discount', [{ ...line, price: 98000 }]],
  ])('changes nothing when %s', async (_name, cart) => {
    const current = state(13, cart);

    expect(await run([current])).toBe('skipped');
    expect(current.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it('stops when the cart or chat it started with is gone', async () => {
    const current = state(13);

    expect(await run([current], { isCurrent: () => false })).toBe('skipped');
    expect(current.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it('gives up when the cart never catches up', async () => {
    const stale = state(12);
    const wait = vi.fn(async () => undefined);

    expect(await run([stale], { wait })).toBe('skipped');
    expect(wait).toHaveBeenCalledTimes(20);
  });

  it('reports skipped when the store has no bargain feature', async () => {
    const current = { ...state(13), applyNegotiatedPrice: undefined };

    expect(await run([current as never])).toBe('skipped');
  });
});
