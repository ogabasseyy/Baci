import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  catalog: vi.fn(),
  row: vi.fn(),
  stock: vi.fn(),
  eq: vi.fn(),
  entry: vi.fn(),
}));
vi.mock('@/lib/chatwoot/is-chat-product-in-stock', () => ({
  isChatProductInStock: mocks.stock,
}));
vi.mock('@/ai/santa-data', () => ({
  getCachedSantaProductList: mocks.catalog,
  fetchSantaProductEntry: mocks.entry,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = (columns: string) => {
        mocks.select(columns);
        return chain;
      };
      chain.eq = (...args: unknown[]) => {
        mocks.eq(...args);
        return chain;
      };
      chain.maybeSingle = () => mocks.row();
      return chain;
    },
  }),
}));

import {
  loadSantaProductTerms,
  SANTA_NO_DEAL_REPLY,
  verifySantaAnswer,
} from './chat-santa-offers';

const MERCHANT = '11111111-1111-4111-8111-111111111111';
const input = (text: string) => ({
  text,
  merchantId: MERCHANT,
  priceNegotiationEnabled: true,
  currency: 'NGN',
});
const grant = (price: number) =>
  `Ho ho ho, deal! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:${price}`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stock.mockResolvedValue(true);
  mocks.entry.mockResolvedValue({
    name: 'Demo Phone X',
    max_discount_percentage: 10,
  });
  mocks.catalog.mockResolvedValue([
    {
      name: 'Demo Phone X',
      price: 100000,
      max_discount_percentage: 10,
      max_margin_discount_percentage: 10,
      brand: null,
    },
  ]);
  mocks.row.mockResolvedValue({
    data: {
      id: 'p-1',
      name: 'Demo Phone X',
      slug: 'demo-phone-x',
      price: 100000,
      has_variants: false,
    },
    error: null,
  });
});

describe('verifySantaAnswer', () => {
  it.each([
    0, -1,
  ])('refuses offers without starting lookups with a %dms budget', async (timeoutMs) => {
    const result = await verifySantaAnswer({
      ...input(grant(90000)),
      timeoutMs,
    });

    expect(result).toEqual({
      reply: SANTA_NO_DEAL_REPLY,
      offers: [],
      dropped: true,
    });
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.stock).not.toHaveBeenCalled();
  });

  it('grants a price at the floor, strips the directive and returns the offer', async () => {
    const result = await verifySantaAnswer(input(grant(90000)));
    expect(mocks.select).toHaveBeenCalledWith(
      expect.not.stringContaining('minimum_order_quantity')
    );
    expect(result).toEqual({
      reply: 'Ho ho ho, deal!',
      offers: [
        {
          productId: 'p-1',
          slug: 'demo-phone-x',
          name: 'Demo Phone X',
          catalogPrice: 100000,
          grantedPrice: 90000,
          currency: 'NGN',
        },
      ],
      dropped: false,
    });
  });

  it('grants no price on a product the chat card cannot add', async () => {
    mocks.row.mockResolvedValue({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: 'demo-phone-6.7',
        price: 100000,
        has_variants: false,
      },
      error: null,
    });
    const result = await verifySantaAnswer(input(grant(90000)));
    expect(result).toEqual({
      reply: SANTA_NO_DEAL_REPLY,
      offers: [],
      dropped: true,
    });
  });

  it('does not grant a single-unit wish for a product with a higher minimum order quantity', async () => {
    mocks.row.mockResolvedValueOnce({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: 'demo-phone-x',
        price: 100000,
        has_variants: false,
        minimum_order_quantity: 2,
      },
      error: null,
    });

    expect(await verifySantaAnswer(input(grant(90000)))).toEqual({
      reply: SANTA_NO_DEAL_REPLY,
      offers: [],
      dropped: true,
    });
    expect(mocks.stock).not.toHaveBeenCalled();
  });

  it('finds a renamed product by the id an offer recorded', async () => {
    // No longer in the sampled prompt list, and renamed since the offer.
    mocks.catalog.mockResolvedValue([]);
    mocks.entry.mockResolvedValue({
      name: 'Demo Phone X Plus',
      max_discount_percentage: 2,
    });
    mocks.row.mockResolvedValue({
      data: {
        id: 'p-1',
        name: 'Demo Phone X Plus',
        slug: 'demo-phone-x',
        price: 100000,
        has_variants: false,
      },
      error: null,
    });

    expect(
      await loadSantaProductTerms({
        merchantId: MERCHANT,
        priceNegotiationEnabled: true,
        currency: 'NGN',
        productId: 'p-1',
      })
    ).toMatchObject({ productId: 'p-1', maxDiscountPercentage: 2 });
    expect(mocks.eq).toHaveBeenCalledWith('id', 'p-1');
    expect(mocks.entry).toHaveBeenCalledWith(
      MERCHANT,
      true,
      'Demo Phone X Plus',
      100000
    );
  });

  it('refuses a discount the live catalog no longer allows', async () => {
    // The cached prompt list still says 10%; today's margin allows 2%.
    mocks.entry.mockResolvedValue({
      name: 'Demo Phone X',
      max_discount_percentage: 2,
    });

    const result = await verifySantaAnswer(input(grant(90000)));

    expect(result).toMatchObject({ offers: [], dropped: true });
    expect(mocks.entry).toHaveBeenCalledWith(
      MERCHANT,
      true,
      'Demo Phone X',
      100000
    );
  });

  it('grants the same rounded price it will charge', async () => {
    const result = await verifySantaAnswer(input(grant(97999.9902)));
    expect(result.offers[0]?.grantedPrice).toBe(98000);
  });

  it('grants no price on a sold-out product', async () => {
    mocks.stock.mockResolvedValue(false);
    const result = await verifySantaAnswer(input(grant(90000)));
    expect(result).toMatchObject({ offers: [], dropped: true });
    expect(mocks.stock).toHaveBeenCalledWith({
      merchantId: MERCHANT,
      slug: 'demo-phone-x',
      currency: 'NGN',
    });
  });

  it('drops a price below the floor and does not promise the deal', async () => {
    const result = await verifySantaAnswer(input(grant(89999)));
    expect(result).toEqual({
      reply: SANTA_NO_DEAL_REPLY,
      offers: [],
      dropped: true,
    });
  });

  it('drops a price above the catalog price', async () => {
    expect((await verifySantaAnswer(input(grant(100001)))).dropped).toBe(true);
  });

  it('does not grant a price for a product with storefront condition offers', async () => {
    mocks.row.mockResolvedValueOnce({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: 'demo-phone-x',
        price: 100000,
        has_variants: false,
        has_condition_offers: true,
      },
      error: null,
    });
    expect(await verifySantaAnswer(input(grant(90000)))).toMatchObject({
      offers: [],
      dropped: true,
    });
    expect(mocks.stock).not.toHaveBeenCalled();
  });

  it('drops an unknown product, a variant product and a failed lookup', async () => {
    mocks.catalog.mockResolvedValueOnce([]);
    expect((await verifySantaAnswer(input(grant(95000)))).dropped).toBe(true);

    mocks.row.mockResolvedValueOnce({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: '',
        price: 100000,
        has_variants: true,
      },
      error: null,
    });
    expect((await verifySantaAnswer(input(grant(95000)))).dropped).toBe(true);

    mocks.row.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect((await verifySantaAnswer(input(grant(95000)))).dropped).toBe(true);

    mocks.catalog.mockRejectedValueOnce(new Error('down'));
    expect((await verifySantaAnswer(input(grant(95000)))).dropped).toBe(true);
  });

  it('uses the live price, not the cached one, for the ceiling', async () => {
    mocks.row.mockResolvedValueOnce({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: 's',
        price: 120000,
        has_variants: false,
      },
      error: null,
    });
    // 90,000 is 25% under the live 120,000: over the 10% ceiling.
    expect((await verifySantaAnswer(input(grant(90000)))).dropped).toBe(true);
  });

  it('passes plain chat through with nothing dropped', async () => {
    expect(
      await verifySantaAnswer(input('Ho ho ho! What do you wish for?'))
    ).toEqual({
      reply: 'Ho ho ho! What do you wish for?',
      offers: [],
      dropped: false,
    });
  });
});
