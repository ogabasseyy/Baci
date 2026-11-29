import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(),
  row: vi.fn(),
  stock: vi.fn(),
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
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = () => mocks.row();
      return chain;
    },
  }),
}));

import { SANTA_NO_DEAL_REPLY, verifySantaAnswer } from './chat-santa-offers';

const input = (text: string) => ({
  text,
  merchantId: '11111111-1111-4111-8111-111111111111',
  priceNegotiationEnabled: true,
  currency: 'NGN',
  shopperMessages: [
    'For Demo Phone X I offer ₦70,000 or ₦70000.001 or ₦0.001',
    'Yes please, ask the team.',
  ],
});
const refused = { reply: SANTA_NO_DEAL_REPLY, offers: [], dropped: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stock.mockResolvedValue(true);
  mocks.entry.mockResolvedValue({
    name: 'Demo Phone X',
    max_discount_percentage: 2,
  });
  mocks.catalog.mockResolvedValue([
    {
      name: 'Demo Phone X',
      price: 100000,
      max_discount_percentage: 2,
      max_margin_discount_percentage: 2,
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

const ask = (price: string, words = 'I will ask the elves.') =>
  `${words} ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:${price}`;
const team = (offeredPrice: number, catalogPrice = 100000) => ({
  productName: 'Demo Phone X',
  offeredPrice,
  catalogPrice,
  currency: 'NGN',
});

describe('verifySantaAnswer passes Santa words on unjudged', () => {
  it('returns the words with placeholders and the checked offer', async () => {
    const result = await verifySantaAnswer(
      input(
        'Granted at {{PRICE:Demo Phone X}}! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toMatchObject({
      reply: 'Granted at {{PRICE:Demo Phone X}}!',
      dropped: false,
      offers: [{ grantedPrice: 98000 }],
    });
  });

  it('refuses a line that both grants and asks the team', async () => {
    expect(
      await verifySantaAnswer(
        input(
          'ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000 ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70000'
        )
      )
    ).toEqual(refused);
  });

  it('refuses a malformed team line rather than showing it', async () => {
    expect(
      await verifySantaAnswer(
        input('Asking! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:free')
      )
    ).toEqual(refused);
  });
});

describe('verifySantaAnswer checks a team request', () => {
  it('returns the checked request and hides the line', async () => {
    const result = await verifySantaAnswer(input(ask('70,000')));
    expect(result).toEqual({
      reply: 'I will ask the elves.',
      offers: [],
      dropped: false,
      teamRequest: team(70000),
    });
  });

  it('uses the live price and limit, not the cached list', async () => {
    mocks.row.mockResolvedValue({
      data: {
        id: 'p-1',
        name: 'Demo Phone X',
        slug: 'demo-phone-x',
        price: 120000,
        has_variants: false,
      },
      error: null,
    });
    const result = await verifySantaAnswer(input(ask('70000')));
    expect(result.teamRequest).toEqual(team(70000, 120000));
  });

  it.each([
    ['an offer Santa could approve itself', ask('99000')],
    [
      'a product Santa does not list',
      ask('7000').replace('Demo Phone X', 'Made Up'),
    ],
    ['another currency', ask('700 USD')],
  ])('refuses %s', async (_label, text) => {
    expect(await verifySantaAnswer(input(text))).toEqual(refused);
  });

  it('refuses an ambiguous or failed live read', async () => {
    mocks.row.mockResolvedValue({ data: null, error: { message: 'multiple' } });
    expect(await verifySantaAnswer(input(ask('70000')))).toEqual(refused);
  });

  it('refuses when the check outlives the shared deadline', async () => {
    mocks.row.mockReturnValue(new Promise(() => undefined));
    expect(
      await verifySantaAnswer({ ...input(ask('70000')), timeoutMs: 20 })
    ).toEqual(refused);
  });

  it('refuses a request the shopper never asked for', async () => {
    expect(
      await verifySantaAnswer({
        ...input(ask('70000')),
        shopperMessages: ['I only have 70k for Demo Phone X'],
      })
    ).toEqual(refused);
  });

  it('refuses a price the shopper never offered for this product', async () => {
    expect(
      await verifySantaAnswer({
        ...input(ask('70000')),
        shopperMessages: [
          '70k for the Galaxy S24',
          'please ask about Demo Phone X',
        ],
      })
    ).toEqual(refused);
  });

  it('rounds the offer up to the minor unit it is shown in', async () => {
    expect(
      (await verifySantaAnswer(input(ask('70000.001')))).teamRequest
        ?.offeredPrice
    ).toBe(70000.01);
    expect(
      (await verifySantaAnswer(input(ask('0.001')))).teamRequest?.offeredPrice
    ).toBe(0.01);
  });
});
