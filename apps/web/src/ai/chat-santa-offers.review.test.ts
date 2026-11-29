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

import {
  SANTA_NO_DEAL_REPLY,
  SANTA_TEAM_REQUEST_REPLY,
  verifySantaAnswer,
} from './chat-santa-offers';

const input = (text: string) => ({
  text,
  merchantId: '11111111-1111-4111-8111-111111111111',
  priceNegotiationEnabled: true,
  currency: 'NGN',
  shopperMessages: [
    'I offer ₦70,000 and 70000.001 and 0.001',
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

describe('bugfix: a spoken price could differ from the verified action', () => {
  it('refuses words granting ₦50,000 beside a verified ₦98,000 line', async () => {
    const result = await verifySantaAnswer(
      input(
        'Wish granted at ₦50,000! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toEqual(refused);
  });

  it('keeps words that grant exactly the verified price', async () => {
    const result = await verifySantaAnswer(
      input(
        'Wish granted at ₦98,000 instead of ₦100,000! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toMatchObject({
      dropped: false,
      offers: [{ grantedPrice: 98000 }],
    });
  });
});

describe('bugfix: a number in the product name read as a spoken price', () => {
  const named = (name: string) => {
    mocks.catalog.mockResolvedValue([
      {
        name,
        price: 100000,
        max_discount_percentage: 2,
        max_margin_discount_percentage: 2,
        brand: null,
      },
    ]);
    mocks.entry.mockResolvedValue({ name, max_discount_percentage: 2 });
    mocks.row.mockResolvedValue({
      data: {
        id: 'p-1',
        name,
        slug: 'demo-phone',
        price: 100000,
        has_variants: false,
      },
      error: null,
    });
  };

  it.each([
    'Demo Phone 256 GB',
    'Laptop Air 2022',
  ])('keeps a correct grant for %s', async (name) => {
    named(name);
    const result = await verifySantaAnswer(
      input(
        `Wish granted for ${name} at ₦98,000! ACTION:ADD_TO_CART|PRODUCT:${name}|PRICE:98000`
      )
    );
    expect(result).toMatchObject({ dropped: false });
  });

  it('still refuses a different spoken price for that product', async () => {
    named('Demo Phone 256 GB');
    const result = await verifySantaAnswer(
      input(
        'Wish granted for Demo Phone 256 GB at ₦60,000! ACTION:ADD_TO_CART|PRODUCT:Demo Phone 256 GB|PRICE:98000'
      )
    );
    expect(result).toEqual(refused);
  });
});

describe('bugfix: team requests were checked against a stale or loose price', () => {
  it('refuses an offer Santa could have approved itself', async () => {
    // 2% off ₦100,000 is ₦98,000: ₦99,000 needs no person.
    expect(await verifySantaAnswer(input(ask('99000')))).toEqual(refused);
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
    expect(result.teamRequest).toEqual({
      productName: 'Demo Phone X',
      offeredPrice: 70000,
      catalogPrice: 120000,
      currency: 'NGN',
    });
    expect(mocks.entry).toHaveBeenCalledWith(
      expect.any(String),
      true,
      'Demo Phone X',
      120000
    );
  });

  it('refuses when two products share the name (ambiguous live read)', async () => {
    mocks.row.mockResolvedValue({ data: null, error: { message: 'multiple' } });
    expect(await verifySantaAnswer(input(ask('70000')))).toEqual(refused);
  });

  it('refuses when the check outlives the shared deadline', async () => {
    mocks.row.mockReturnValue(new Promise(() => undefined));
    const result = await verifySantaAnswer({
      ...input(ask('70000')),
      timeoutMs: 20,
    });
    expect(result).toEqual(refused);
  });
});

describe('bugfix: an action-only team request left the shopper with no reply', () => {
  it('tells the shopper the team will look', async () => {
    const result = await verifySantaAnswer(input(ask('70000', '')));
    expect(result.reply).toBe(
      `${SANTA_TEAM_REQUEST_REPLY}\n\nWish sent to the team: Demo Phone X at ₦70,000.`
    );
    expect(result.teamRequest?.offeredPrice).toBe(70000);
  });
});

describe('bugfix: Codex round 2 on Santa words and team requests', () => {
  it('refuses a reply that reveals the discount limit', async () => {
    expect(
      await verifySantaAnswer(
        input('Ho ho! My Maximum Discount is 2% for that.')
      )
    ).toEqual(refused);
  });

  it('refuses a team request whose price is in another currency', async () => {
    expect(await verifySantaAnswer(input(ask('700 USD')))).toEqual(refused);
  });

  it('accepts the store currency as a suffix', async () => {
    const result = await verifySantaAnswer(input(ask('70,000 NGN')));
    expect(result.teamRequest?.offeredPrice).toBe(70000);
  });

  it('replaces words naming another price with the checked wish', async () => {
    const result = await verifySantaAnswer(
      input(ask('70000', 'I will ask the elves about ₦50,000.'))
    );
    expect(result.reply).not.toContain('50,000');
    expect(result.reply).toContain('Demo Phone X');
    expect(result.reply).toContain('₦70,000');
  });

  it('always tells the shopper exactly which wish went to the team', async () => {
    const result = await verifySantaAnswer(
      input(ask('70000', 'Let me ask the elves!'))
    );
    expect(result.reply).toBe(
      `${SANTA_TEAM_REQUEST_REPLY}\n\nWish sent to the team: Demo Phone X at ₦70,000.`
    );
  });
});
