import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ catalog: vi.fn() }));
vi.mock('@/ai/santa-data', () => ({
  getCachedSantaProductList: mocks.catalog,
}));

import {
  parseSantaTeamRequests,
  stripSantaTeamRequests,
  verifySantaTeamRequest,
} from './chat-santa-team-request';

const base = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  priceNegotiationEnabled: true,
  currency: 'NGN',
  productName: 'Demo Phone X',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.catalog.mockResolvedValue([
    {
      name: 'Demo Phone X',
      price: 100000,
      max_discount_percentage: 2,
      max_margin_discount_percentage: 2,
      brand: null,
    },
  ]);
});

describe('parseSantaTeamRequests', () => {
  it('reads the product and offer, with separators and a currency', () => {
    const text =
      'Let me ask the elves! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70,000 NGN.';
    expect(parseSantaTeamRequests(text)).toEqual([
      { productName: 'Demo Phone X', price: 70000 },
    ]);
    expect(stripSantaTeamRequests(text)).toBe('Let me ask the elves!');
  });

  it('does not read a negative offer', () => {
    expect(
      parseSantaTeamRequests('ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:-5')
    ).toEqual([]);
  });
});

describe('verifySantaTeamRequest', () => {
  it('describes a listed product and a real lower offer', async () => {
    expect(await verifySantaTeamRequest({ ...base, price: 70000 })).toEqual({
      productName: 'Demo Phone X',
      offeredPrice: 70000,
      catalogPrice: 100000,
      currency: 'NGN',
    });
  });

  it.each([
    0,
    -1,
    100000,
    150000,
    Number.NaN,
  ])('refuses an offer of %s', async (price) => {
    expect(await verifySantaTeamRequest({ ...base, price })).toBeNull();
  });

  it('refuses a product Santa does not list', async () => {
    expect(
      await verifySantaTeamRequest({
        ...base,
        productName: 'Made Up Phone',
        price: 1000,
      })
    ).toBeNull();
  });
});
