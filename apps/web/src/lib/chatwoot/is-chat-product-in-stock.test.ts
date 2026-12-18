import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ snapshot: vi.fn(), card: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mocks.snapshot,
}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: () => ({}) }));
vi.mock('./product-card-projection', () => ({
  projectChatwootProductCard: mocks.card,
}));

import { isChatProductInStock } from './is-chat-product-in-stock';

const input = { merchantId: 'm-1', slug: 'demo-phone-x', currency: 'NGN' };
const found = {
  status: 'found',
  value: { kind: 'product', product: { id: 'p-1' } },
};
const card = (availability: string) => ({
  ok: true,
  product: { availability },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.snapshot.mockResolvedValue(found);
  mocks.card.mockReturnValue(card('in_stock'));
});

describe('isChatProductInStock', () => {
  it('uses the same stock answer as the chat’s product card', async () => {
    expect(await isChatProductInStock(input)).toBe(true);
    expect(mocks.card).toHaveBeenCalledWith({
      merchantId: 'm-1',
      currency: 'NGN',
      product: { id: 'p-1' },
      requestedSlug: 'demo-phone-x',
    });
  });

  it.each([
    ['it is sold out', () => mocks.card.mockReturnValue(card('out_of_stock'))],
    ['the card refuses it', () => mocks.card.mockReturnValue({ ok: false })],
    [
      'it is gone',
      () => mocks.snapshot.mockResolvedValue({ status: 'not_found' }),
    ],
    [
      'it moved to another address',
      () =>
        mocks.snapshot.mockResolvedValue({
          status: 'found',
          value: { kind: 'redirect', target: {} },
        }),
    ],
  ])('says no when %s', async (_name, arrange) => {
    arrange();

    expect(await isChatProductInStock(input)).toBe(false);
  });

  it('throws when stock cannot be read, so it is not taken as sold out', async () => {
    mocks.snapshot.mockResolvedValue({ status: 'unavailable' });

    await expect(isChatProductInStock(input)).rejects.toThrow();
  });
});
