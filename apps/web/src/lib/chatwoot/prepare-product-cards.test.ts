import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';

const mocks = vi.hoisted(() => ({
  createPublicClient: vi.fn(),
  readSnapshot: vi.fn(),
  projectCard: vi.fn(),
}));

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mocks.readSnapshot,
}));
vi.mock('./product-card-projection', () => ({
  projectChatwootProductCard: mocks.projectCard,
}));

import { prepareChatwootProductCards } from './prepare-product-cards';

const baseCard: ChatAutoReplyProduct = {
  name: 'iPhone 13',
  slug: 'iphone-13',
  currency: 'NGN',
  storeSlug: 'example',
};

describe('prepareChatwootProductCards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createPublicClient.mockReturnValue({ tag: 'public-client' });
  });

  it('attaches initialProduct and imageUrl when snapshot and projection succeed', async () => {
    const projectedProduct = {
      name: 'iPhone 13',
      slug: 'iphone-13',
      currency: 'NGN',
      availability: 'in_stock' as const,
      price: 385000,
      image: 'https://cdn.example.test/iphone-13.avif',
      variants: [],
    };
    mocks.readSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: { kind: 'product', product: { id: 'p-1' } },
    });
    mocks.projectCard.mockReturnValueOnce({
      ok: true,
      product: projectedProduct,
    });

    const [prepared] = await prepareChatwootProductCards(
      'merchant-1',
      [baseCard],
      'example'
    );
    expect(prepared).toEqual({
      ...baseCard,
      imageUrl: 'https://cdn.example.test/iphone-13.avif',
      initialProduct: projectedProduct,
    });
  });

  it('skips storefrontOnly or missing-currency cards without querying snapshots', async () => {
    const cards: ChatAutoReplyProduct[] = [
      {
        ...baseCard,
        storefrontOnly: true,
        storeSlug: 'example',
        productPath: '/example/smartphones/iphone-13',
      },
      { name: 'Mystery', slug: 'mystery', storeSlug: 'example' },
    ];
    const result = await prepareChatwootProductCards(
      'merchant-1',
      cards,
      'example'
    );
    expect(result).toEqual(cards);
    expect(mocks.readSnapshot).not.toHaveBeenCalled();
  });

  it('omits an already storefront-only card when it has no verified product page', async () => {
    expect(
      await prepareChatwootProductCards(
        'merchant-1',
        [{ ...baseCard, storefrontOnly: true }],
        'example'
      )
    ).toEqual([]);
    expect(mocks.readSnapshot).not.toHaveBeenCalled();
  });

  it('omits storefront-only cards with a matching path to a different store', async () => {
    const foreignCard = {
      ...baseCard,
      storefrontOnly: true,
      storeSlug: 'other-shop',
      productPath: '/other-shop/smartphones/iphone-13',
    };
    expect(
      await prepareChatwootProductCards('merchant-1', [foreignCard], 'example')
    ).toEqual([]);
    expect(mocks.readSnapshot).not.toHaveBeenCalled();
  });

  it('omits cards missing store identity when a verified store is available', async () => {
    expect(
      await prepareChatwootProductCards(
        'merchant-1',
        [{ ...baseCard, storeSlug: undefined }],
        'example'
      )
    ).toEqual([]);
    expect(mocks.readSnapshot).not.toHaveBeenCalled();
  });

  it('omits cards and skips the snapshot client without a verified store', async () => {
    expect(
      await prepareChatwootProductCards('merchant-1', [
        { ...baseCard, storeSlug: undefined },
        baseCard,
      ])
    ).toEqual([]);
    expect(mocks.createPublicClient).not.toHaveBeenCalled();
  });

  it('keeps the verified card when other cards have missing or different stores', async () => {
    const verified = { ...baseCard, storeSlug: 'EXAMPLE' };
    mocks.readSnapshot.mockResolvedValueOnce({ status: 'not_found' });

    await expect(
      prepareChatwootProductCards(
        'merchant-1',
        [
          verified,
          { ...baseCard, slug: 'unscoped', storeSlug: undefined },
          { ...baseCard, slug: 'foreign', storeSlug: 'another-store' },
        ],
        'example'
      )
    ).resolves.toEqual([verified]);
    expect(mocks.readSnapshot).toHaveBeenCalledTimes(1);
  });

  it('offers a product page when condition-specific options require the storefront', async () => {
    mocks.readSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: { kind: 'product', product: { id: 'p-1' } },
    });
    mocks.projectCard.mockReturnValueOnce({
      ok: false,
      code: 'unsupported_condition_offers',
    });
    const card = {
      ...baseCard,
      storeSlug: 'example',
      productPath: '/example/smartphones/iphone-13',
    };
    expect(
      await prepareChatwootProductCards('merchant-1', [card], 'example')
    ).toEqual([{ ...card, storefrontOnly: true }]);
  });

  it('omits a storefront-only card with an unverified path discovered during preparation', async () => {
    mocks.readSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: { kind: 'product', product: { id: 'p-1' } },
    });
    mocks.projectCard.mockReturnValueOnce({
      ok: false,
      code: 'unsupported_condition_offers',
    });
    const card = {
      ...baseCard,
      storeSlug: 'example',
      productPath: '/another-shop/smartphones/iphone-13',
    };
    expect(
      await prepareChatwootProductCards('merchant-1', [card], 'example')
    ).toEqual([]);
  });

  it('falls back to the original card on missing, non-product, or rejected snapshots', async () => {
    mocks.readSnapshot
      .mockResolvedValueOnce({ status: 'not_found' })
      .mockResolvedValueOnce({
        status: 'found',
        value: { kind: 'redirect', to: '/other' },
      })
      .mockResolvedValueOnce({
        status: 'found',
        value: { kind: 'product', product: { id: 'p-3' } },
      });
    mocks.projectCard.mockReturnValueOnce({ ok: false, reason: 'mismatch' });

    const cards = [
      { ...baseCard, slug: 'missing' },
      { ...baseCard, slug: 'redirect' },
      { ...baseCard, slug: 'rejected' },
    ];
    expect(
      await prepareChatwootProductCards('merchant-1', cards, 'example')
    ).toEqual(cards);
  });

  it('falls back cleanly when snapshot reads throw or public client creation fails', async () => {
    mocks.readSnapshot.mockRejectedValueOnce(new Error('timeout'));
    expect(
      await prepareChatwootProductCards('merchant-1', [baseCard], 'example')
    ).toEqual([baseCard]);

    mocks.createPublicClient.mockImplementationOnce(() => {
      throw new Error('config missing');
    });
    expect(
      await prepareChatwootProductCards('merchant-1', [baseCard], 'example')
    ).toEqual([baseCard]);
  });

  it('omits initialProduct when the serialized snapshot exceeds the 24 KB cutoff', async () => {
    const hugeProduct = {
      name: 'iPhone 13',
      slug: 'iphone-13',
      currency: 'NGN',
      availability: 'in_stock' as const,
      price: 385000,
      image: 'https://cdn.example.test/iphone-13.avif',
      variants: [{ sku: 'A'.repeat(25_000) }],
    };
    mocks.readSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: { kind: 'product', product: { id: 'p-1' } },
    });
    mocks.projectCard.mockReturnValueOnce({
      ok: true,
      product: hugeProduct,
    });

    const [prepared] = await prepareChatwootProductCards(
      'merchant-1',
      [baseCard],
      'example'
    );
    expect(prepared).toEqual({
      ...baseCard,
      imageUrl: 'https://cdn.example.test/iphone-13.avif',
    });
    expect(prepared).not.toHaveProperty('initialProduct');
  });
});
