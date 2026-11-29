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

const ask = (words = 'I will ask the elves.') =>
  `${words} ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70,000 NGN`;

describe('verifySantaAnswer passes Santa words on unjudged', () => {
  it('returns the words and the checked offer', async () => {
    const result = await verifySantaAnswer(
      input(
        'Your wish is granted! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000'
      )
    );
    expect(result).toEqual({
      reply: 'Your wish is granted!',
      dropped: false,
      offers: [expect.objectContaining({ grantedPrice: 98000 })],
    });
  });

  it('refuses a malformed line rather than showing it', async () => {
    expect(
      await verifySantaAnswer(
        input('Hi! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:free')
      )
    ).toEqual(refused);
  });

  it('refuses a price below the floor, naming the product for the team', async () => {
    expect(
      await verifySantaAnswer(
        input('Deal! ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:50000')
      )
    ).toEqual({ ...refused, productHint: 'Demo Phone X' });
  });
});

describe('verifySantaAnswer reads an ASK_TEAM line only as a wish for a person', () => {
  it('marks it and names the listed product, with no price check', async () => {
    expect(await verifySantaAnswer(input(ask()))).toEqual({
      reply: 'I will ask the elves.',
      offers: [],
      dropped: false,
      askedTeam: true,
      productHint: 'Demo Phone X',
    });
    expect(mocks.row).not.toHaveBeenCalled();
  });

  it('names no product Santa does not list', async () => {
    const result = await verifySantaAnswer(
      input(ask().replace('Demo Phone X', 'Made Up'))
    );
    expect(result.askedTeam).toBe(true);
    expect(result.productHint).toBeUndefined();
  });

  it('never passes a grant made in the same breath', async () => {
    const result = await verifySantaAnswer(
      input(`ACTION:ADD_TO_CART|PRODUCT:Demo Phone X|PRICE:98000 ${ask('')}`)
    );
    expect(result).toMatchObject({ offers: [], askedTeam: true });
  });
});

describe('bugfix: a stalled catalog cannot hold the team handover', () => {
  it('answers without the product name within the caller timeout', async () => {
    vi.useFakeTimers();
    try {
      mocks.catalog.mockReturnValue(new Promise(() => {}));
      const done = vi.fn();
      void verifySantaAnswer({ ...input(ask()), timeoutMs: 1_000 }).then(done);
      await vi.advanceTimersByTimeAsync(1_050);
      expect(done).toHaveBeenCalledWith(
        expect.objectContaining({ askedTeam: true })
      );
      expect(done.mock.calls[0]?.[0].productHint).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
