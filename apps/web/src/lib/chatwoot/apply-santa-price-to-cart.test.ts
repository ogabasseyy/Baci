import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getCart: vi.fn(), mutateCart: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/cart/service', () => mocks);

import { applySantaPriceToCart } from './apply-santa-price-to-cart';

const line = {
  id: 'line-1',
  item: { productId: 'p-1' },
  quantity: 1,
  unitPriceMinor: 10_000_000,
};
const deps = { client: {}, principal: {} } as never;
const apply = (operationId = 'add-request-01') =>
  applySantaPriceToCart({
    ...(deps as { client: never; principal: never }),
    offer: { productId: 'p-1', grantedPrice: 98000 },
    addOperationId: operationId,
  });
const cartWith = (...lines: object[]) =>
  mocks.getCart.mockResolvedValue({ ok: true, cart: { version: 13, lines } });

beforeEach(() => {
  vi.clearAllMocks();
  cartWith(line);
  mocks.mutateCart.mockResolvedValue({ ok: true });
});

describe('applySantaPriceToCart', () => {
  it('saves Santa’s price with the cart’s bargain command', async () => {
    expect(await apply()).toBe('applied');
    expect(mocks.mutateCart).toHaveBeenCalledWith(deps, {
      command: {
        type: 'set_negotiated_price',
        lineId: 'line-1',
        negotiatedUnitPriceMinor: 9_800_000,
      },
      expectedVersion: 13,
      operationId: 'santa-add-request-01',
    });
  });

  it('keeps the operation id within the cart’s limit', async () => {
    await apply('a'.repeat(128));

    expect(mocks.mutateCart.mock.calls[0][1].operationId).toHaveLength(128);
  });

  it.each([
    ['the item was already in the cart', [{ ...line, quantity: 2 }]],
    ['two lines hold the product', [line, { ...line, id: 'line-2' }]],
    ['the added line is missing', []],
  ])('reports not applied when %s', async (_name, lines) => {
    cartWith(...lines);

    expect(await apply()).toBe('not_applied');
    expect(mocks.mutateCart).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a retried add already priced it',
      { negotiatedUnitPriceMinor: 9_800_000 },
    ],
    ['the price already fell to Santa’s', { unitPriceMinor: 9_800_000 }],
  ])('changes nothing when %s', async (_name, change) => {
    cartWith({ ...line, ...change });

    expect(await apply()).toBe('already_priced');
    expect(mocks.mutateCart).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the cart cannot be read',
      () => mocks.getCart.mockResolvedValue({ ok: false }),
    ],
    [
      'the cart moved on',
      () => mocks.mutateCart.mockResolvedValue({ ok: false }),
    ],
    [
      'the read throws',
      () => mocks.getCart.mockRejectedValue(new Error('down')),
    ],
  ])('never fails the add when %s', async (_name, arrange) => {
    arrange();

    expect(await apply()).toBe('not_applied');
  });
});
