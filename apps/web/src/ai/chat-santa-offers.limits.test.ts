import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_AUTO_REPLY_MAX_LENGTH } from '@/schemas/chat-auto-reply';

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

describe('bugfix: Codex round 3 on Santa words and team requests', () => {
  it.each([
    'Deal! You can have it for fifty thousand naira.',
    'Deal, it is yours for 50k!',
  ])('refuses a spelled-out spoken grant: %s', async (text) => {
    expect(await verifySantaAnswer(input(text))).toEqual(refused);
  });

  it('refuses a spelled-out price beside a verified line', async () => {
    const result = await verifySantaAnswer(
      input(
        'Wish granted for fifty thousand naira! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toEqual(refused);
  });

  it.each([
    'Yes, you can pay in three installments.',
    'Just pay a 30% down payment and the rest later!',
    'Ho ho! Pay small small and it is yours.',
  ])('refuses a payment-plan promise: %s', async (text) => {
    expect(await verifySantaAnswer(input(text))).toEqual(refused);
  });

  it('refuses a team request the shopper never asked for', async () => {
    const result = await verifySantaAnswer({
      ...input(ask('70000')),
      shopperMessages: ['I only have 70k for Demo Phone X'],
    });
    expect(result).toEqual(refused);
  });

  it('keeps a team request the shopper agreed to', async () => {
    const result = await verifySantaAnswer({
      ...input(ask('70000')),
      shopperMessages: ['I can pay 70k', 'Yes, please check with the team'],
    });
    expect(result.teamRequest?.offeredPrice).toBe(70000);
  });

  it('rounds an offer to the minor unit it is shown in', async () => {
    const result = await verifySantaAnswer(input(ask('70000.001')));
    expect(result.teamRequest?.offeredPrice).toBe(70000.01);
  });

  it('never tells the team ₦0 for a tiny offer', async () => {
    const result = await verifySantaAnswer(input(ask('0.001')));
    expect(result.teamRequest?.offeredPrice).toBe(0.01);
    expect(result.reply).toContain('₦0.01');
  });

  it('keeps the fixed wish line when Santa writes at length', async () => {
    const result = await verifySantaAnswer(
      input(ask('70000', `Ho ho ho! ${'Merry Christmas! '.repeat(80)}`))
    );
    expect(result.reply.length).toBeLessThanOrEqual(CHAT_AUTO_REPLY_MAX_LENGTH);
    expect(result.reply).toMatch(
      /Wish sent to the team: Demo Phone X at ₦70,000\.$/
    );
  });
});

describe('bugfix: Codex round 4 on Santa words', () => {
  it('keeps a verified grant written as "₦98,000 naira"', async () => {
    const result = await verifySantaAnswer(
      input(
        'Wish granted at ₦98,000 naira! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toMatchObject({ dropped: false });
  });

  it('keeps an honest no to instalments', async () => {
    const text =
      "I can't offer installments, little one; checkout will show the ways to pay.";
    expect(await verifySantaAnswer(input(text))).toEqual({
      reply: text,
      offers: [],
      dropped: false,
    });
  });

  it('never passes on a promise that the team will approve', async () => {
    const result = await verifySantaAnswer(
      input(ask('70000', 'The team will definitely approve your wish!'))
    );
    expect(result.reply).not.toMatch(/approve/i);
    expect(result.reply).toContain(
      'Wish sent to the team: Demo Phone X at ₦70,000.'
    );
  });
});

describe('bugfix: Codex round 5', () => {
  it('refuses a team request at a price the shopper never offered', async () => {
    const result = await verifySantaAnswer({
      ...input(ask('70000')),
      shopperMessages: ['Yes, please ask them what they can do'],
    });
    expect(result).toEqual(refused);
  });

  it('keeps a team request at an offer from an earlier shopper turn', async () => {
    const result = await verifySantaAnswer({
      ...input(ask('70000')),
      shopperMessages: ['I can only pay 70k for Demo Phone X', 'yes please'],
    });
    expect(result.teamRequest?.offeredPrice).toBe(70000);
  });

  it('keeps a valid grant when Santa writes a numeric name in other case', async () => {
    const name = 'Nokia 105';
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
        slug: 'nokia-105',
        price: 100000,
        has_variants: false,
      },
      error: null,
    });
    const result = await verifySantaAnswer(
      input(
        'Deal, nokia 105 is yours for ₦98,000! ACTION:ADD_TO_CART|PRODUCT:Nokia 105|PRICE:98000'
      )
    );
    expect(result).toMatchObject({ dropped: false });
  });
});
