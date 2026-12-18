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
const deps = {
  client: {},
  principal: { allowedOperations: ['add', 'set_negotiated_price'] },
} as never;
const saved = (price: number, status = 'accepted') => ({
  ok: true,
  cart: {
    lines: [
      {
        ...line,
        negotiationStatus: status,
        negotiatedUnitPriceMinor: price,
        unitPriceMinor: status === 'accepted' ? price : line.unitPriceMinor,
      },
    ],
  },
});
const apply = (operationId = 'add-request-01') =>
  applySantaPriceToCart({
    ...(deps as { client: never; principal: never }),
    offer: { productId: 'p-1', grantedPrice: 98000, currency: 'NGN' },
    addOperationId: operationId,
  });
const cartWith = (...lines: object[]) =>
  mocks.getCart.mockResolvedValue({
    ok: true,
    cart: { currency: 'NGN', version: 13, lines },
  });

beforeEach(() => {
  vi.clearAllMocks();
  cartWith(line);
  mocks.mutateCart.mockResolvedValue(saved(9_800_000));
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
      operationId: 'santa-0-add-request-01',
    });
  });

  it('replaces a worse bargain already on the line with Santa’s price', async () => {
    cartWith({
      ...line,
      negotiationStatus: 'accepted',
      negotiatedUnitPriceMinor: 9_900_000,
      unitPriceMinor: 9_900_000,
    });

    expect(await apply()).toBe('applied');
    expect(
      mocks.mutateCart.mock.calls[0][1].command.negotiatedUnitPriceMinor
    ).toBe(9_800_000);
  });

  it('reports not applied when the cart only stored it as proposed', async () => {
    mocks.mutateCart.mockResolvedValue(saved(9_800_000, 'pending'));

    expect(await apply()).toBe('not_applied');
  });

  it('rounds an exact 2% offer up, inside the cart’s limit', async () => {
    cartWith({ ...line, unitPriceMinor: 9999 });
    mocks.mutateCart.mockResolvedValue(saved(9800));

    expect(
      await applySantaPriceToCart({
        ...(deps as { client: never; principal: never }),
        offer: { productId: 'p-1', grantedPrice: 97.9902, currency: 'NGN' },
        addOperationId: 'add-request-01',
      })
    ).toBe('applied');
    expect(
      mocks.mutateCart.mock.calls[0][1].command.negotiatedUnitPriceMinor
    ).toBe(9800);
  });

  it('says so when the cart session may add but not bargain', async () => {
    const outcome = await applySantaPriceToCart({
      client: {} as never,
      principal: { allowedOperations: ['add'] } as never,
      offer: { productId: 'p-1', grantedPrice: 98000, currency: 'NGN' },
      addOperationId: 'add-request-01',
    });

    expect(outcome).toBe('not_permitted');
    expect(mocks.mutateCart).not.toHaveBeenCalled();
  });

  it('prices nothing when the cart is in another currency', async () => {
    mocks.getCart.mockResolvedValue({
      ok: true,
      cart: { currency: 'USD', version: 13, lines: [line] },
    });

    expect(await apply()).toBe('no_longer_holds');
    expect(mocks.mutateCart).not.toHaveBeenCalled();
  });

  it('counts a price the cart saved although the reply was lost', async () => {
    mocks.mutateCart.mockResolvedValue({
      ok: false,
      code: 'temporarily_unavailable',
    });
    mocks.getCart
      .mockResolvedValueOnce({
        ok: true,
        cart: { currency: 'NGN', version: 13, lines: [line] },
      })
      .mockResolvedValueOnce({
        ok: true,
        cart: { currency: 'NGN', version: 14, ...saved(9_800_000).cart },
      });

    expect(await apply()).toBe('applied');
  });

  it('retries on the fresh cart after another edit clashed', async () => {
    mocks.mutateCart
      .mockResolvedValueOnce({ ok: false, code: 'version_conflict' })
      .mockResolvedValueOnce(saved(9_800_000));

    expect(await apply()).toBe('applied');
    expect(mocks.mutateCart.mock.calls[1][1].operationId).toBe(
      'santa-1-add-request-01'
    );
  });

  it('gives up after one retry', async () => {
    mocks.mutateCart.mockResolvedValue({
      ok: false,
      code: 'version_conflict',
    });

    expect(await apply()).toBe('not_applied');
    expect(mocks.mutateCart).toHaveBeenCalledTimes(2);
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
      { negotiationStatus: 'accepted', unitPriceMinor: 9_800_000 },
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
