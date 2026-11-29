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
    'I offer ₦70,000 or ₦70000.001 or ₦0.001',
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

describe('bugfix: Santa promised a below-floor price in words with no ACTION line', () => {
  it('replaces a spoken grant that no offer backs with the refusal', async () => {
    const result = await verifySantaAnswer(
      input('Ho ho ho! Wish granted: Demo Phone X is yours for ₦50,000!')
    );
    expect(result).toEqual(refused);
  });

  it('keeps a kind naughty-list refusal that repeats the low offer', async () => {
    const text =
      'Ho ho ho! ₦50,000 for Demo Phone X lands you on my naughty list. I cannot grant that one.';
    expect(await verifySantaAnswer(input(text))).toEqual({
      reply: text,
      offers: [],
      dropped: false,
    });
  });
});

describe('Santa asks the team about a wish it cannot approve', () => {
  it('returns the checked request and hides the directive', async () => {
    const result = await verifySantaAnswer(
      input(
        'That is below what I can approve, so I will ask the elves at the workshop. ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70,000'
      )
    );
    expect(result).toEqual({
      reply: `${SANTA_TEAM_REQUEST_REPLY}\n\nWish sent to the team: Demo Phone X at ₦70,000.`,
      offers: [],
      dropped: false,
      teamRequest: {
        productName: 'Demo Phone X',
        offeredPrice: 70000,
        catalogPrice: 100000,
        currency: 'NGN',
      },
    });
  });

  it('refuses rather than promise a person when the request names nothing real', async () => {
    const result = await verifySantaAnswer(
      input('I will ask the team. ACTION:ASK_TEAM|PRODUCT:Made Up|PRICE:7000')
    );
    expect(result).toEqual(refused);
  });

  it('refuses when the request cannot be checked', async () => {
    mocks.catalog.mockRejectedValueOnce(new Error('down'));
    const result = await verifySantaAnswer(
      input('Asking! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70000')
    );
    expect(result).toEqual(refused);
  });

  it('refuses a malformed request line rather than showing it', async () => {
    expect(
      await verifySantaAnswer(
        input('Asking! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:free')
      )
    ).toEqual(refused);
  });

  it('refuses a reply that both grants and asks the team', async () => {
    expect(
      await verifySantaAnswer(
        input(
          'ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000 ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70000'
        )
      )
    ).toEqual(refused);
  });
});

describe('Santa refusal wording', () => {
  it('is a kind naughty-list reply that promises no payment plan', () => {
    expect(SANTA_NO_DEAL_REPLY).toMatch(/naughty list/i);
    expect(SANTA_NO_DEAL_REPLY).not.toMatch(
      /payment plan|instal|down payment/i
    );
  });
});
