import { describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { buildFastCatalogReply } from './fast-catalog-reply';

const categories = [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }];
const product: ChatProductResult = {
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  has_variants: false,
  id: 'phone-1',
  image_url: null,
  manage_stock: false,
  name: 'iPhone 16',
  price: 200_000,
  slug: 'iphone-16',
  status: 'active',
  stock: 0,
};

describe('buildFastCatalogReply', () => {
  it('returns only server-owned catalog products and does not claim an unverified gaming ranking', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Best gaming phones'],
      categories,
      load
    );

    expect(result?.events[0]?.products.map((item) => item.name)).toEqual([
      'iPhone 16',
    ]);
    expect(result?.text).toContain('iPhone 16');
    expect(result?.text).toContain('catalog marks these for gaming');
    expect(result?.text).not.toMatch(/best gaming|snapdragon|\b2024\b/i);
    expect(result?.catalogChecked).toBe(true);
  });

  it('returns a safe message if the catalog lookup fails', async () => {
    const result = await buildFastCatalogReply(
      ['Show me phones'],
      categories,
      async () => {
        throw new Error('database unavailable');
      }
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/couldn.t|unable|unavailable/i);
    expect(result?.text).not.toContain('iPhone');
    expect(result?.unavailable).toBe(true);
  });

  it('marks invalid presentation data as unavailable rather than a verified empty search', async () => {
    const result = await buildFastCatalogReply(
      ['Show me phones'],
      categories,
      async () => [{ ...product, price: Number.NaN }]
    );
    expect(result?.unavailable).toBe(true);
    expect(result?.catalogChecked).toBeUndefined();
  });

  it('leaves order and payment questions to the existing route', async () => {
    const load = vi.fn(async () => [product]);
    expect(
      await buildFastCatalogReply(['Cancel my iPhone order'], categories, load)
    ).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('does not claim that a bounded empty search proves the store has no matching product', async () => {
    const result = await buildFastCatalogReply(
      ['Phones under 500k'],
      categories,
      async () => []
    );
    expect(result?.events).toEqual([]);
    expect(result?.unavailable).toBeUndefined();
    expect(result?.catalogChecked).toBe(true);
    expect(result?.text).not.toMatch(
      /(?:do not|don.t|no longer) (?:have|sell)/i
    );
  });

  it('explains when it cannot verify the requested product options', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Show me used phones'],
      categories,
      load
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/condition|options/i);
    expect(load).not.toHaveBeenCalled();
  });

  it('asks for a product type rather than searching a categoryless Pro Plus model', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Do you have Tecno Spark 40 Pro+?'],
      categories,
      load
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/phone or an accessory/i);
    expect(load).not.toHaveBeenCalled();
  });

  it('asks for the full model again after a short product-type answer', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Do you have Tecno Spark 40 Pro+ under 300k?', 'A phone'],
      categories,
      load
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/repeat.*product name/i);
    expect(load).not.toHaveBeenCalled();
  });

  it('does not load a broad phone list after a type and budget reply', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Do you have Tecno Spark 40 Pro+?', 'A phone under 300k'],
      categories,
      load
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/repeat.*product name/i);
    expect(load).not.toHaveBeenCalled();
  });

  it('asks customers to distinguish a Max model from their budget', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Do you have iPhone 15 max ₦500k?'],
      categories,
      load
    );
    expect(result?.events).toEqual([]);
    expect(result?.text).toMatch(/max.*product name.*budget/i);
    expect(result?.text).toMatch(/under/i);
    expect(load).not.toHaveBeenCalled();
  });

  it.each([
    ['Show me phones under 500 USD', 'NGN'],
    ['Show me phones under 500k naira', 'USD'],
  ])('asks for a store-currency budget without searching: %s', async (text, currency) => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      [text],
      categories,
      load,
      currency
    );
    expect(result?.text).toMatch(/store.s currency/i);
    expect(result?.text).toMatch(/can.t convert/i);
    expect(result?.text).toMatch(/at most 5000/i);
    expect(load).not.toHaveBeenCalled();
  });

  it('tells customers to include the product when restarting an unsupported range', async () => {
    const load = vi.fn(async () => [product]);
    const result = await buildFastCatalogReply(
      ['Show phones between 100k and 500k', 'At most 300k'],
      categories,
      load,
      'NGN'
    );
    expect(result?.text).toMatch(/new message.*product type.*at most/i);
    expect(load).not.toHaveBeenCalled();
    await buildFastCatalogReply(
      ['Show phones between 100k and 500k', 'Phones at most 300k'],
      categories,
      load,
      'NGN'
    );
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ maxPrice: 300_000, exclusiveMaxPrice: false })
    );
  });

  it('searches the clarified product within the stated budget', async () => {
    const load = vi.fn(async () => [product]);
    await buildFastCatalogReply(
      ['Do you have iPhone 15 max ₦500k?', 'iPhone 15 under ₦500k'],
      categories,
      load
    );
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'iPhone 15', maxPrice: 500_000 })
    );
  });

  it('tells customers to check accessory compatibility', async () => {
    const result = await buildFastCatalogReply(
      ['Show me chargers'],
      categories,
      async () => [product]
    );
    expect(result?.text).toMatch(/compatib/i);
  });

  it('asks the customer which item they mean after a broad search', async () => {
    const result = await buildFastCatalogReply(
      ['Show phones', 'How much is it?'],
      categories,
      async () => [product]
    );
    expect(result?.text).toMatch(/which product/i);
    expect(result?.events).toEqual([]);
  });
});

it('binds the verified search ceiling and comparator to visible cards', async () => {
  const { discoveryChoices } = await import(
    '@/lib/ekaette-shopping/discovery-choices'
  );
  const reply = await buildFastCatalogReply(
    ['Show me phones under ₦400,000'],
    categories,
    async () => [{ ...product, id: '22222222-2222-4222-8222-222222222222' }],
    'NGN'
  );
  if (!reply) throw Error('missing cards');
  expect(discoveryChoices(reply)?.budget).toEqual({
    amount: 400000,
    currency: 'NGN',
    exclusive: true,
  });
});

it.each([
  ['Show me phones', 300000, true],
  ['Show me phones under ₦200000', 200000, true],
] as const)('uses one effective ceiling for retrieval and memory on %s', async (question, amount, exclusive) => {
  const load = vi.fn(async () => []);
  const result = await buildFastCatalogReply(
    [question],
    categories,
    load,
    'NGN',
    { currency: 'NGN', amount: 300000, exclusive: true }
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: amount, exclusiveMaxPrice: exclusive })
  );
  expect(result?.searchBudget).toEqual({ amount, currency: 'NGN', exclusive });
});

it('withdraws a prior ceiling before fetching the next cards', async () => {
  const load = vi.fn(async (_intent: unknown) => []);
  const result = await buildFastCatalogReply(
    ['Show me phones under ₦200000', 'Show me phones'],
    categories,
    load,
    'NGN',
    null
  );
  expect(load).toHaveBeenCalledOnce();
  expect(load.mock.calls[0][0]).not.toHaveProperty('maxPrice');
  expect(result?.searchBudget).toBeUndefined();
});

it('records a resolved category even if the connector returns no matches', async () => {
  const result = await buildFastCatalogReply(
    ['Show me phones'],
    categories,
    async () => []
  );
  expect(result).toMatchObject({
    catalogChecked: true,
    searchScope: 'category',
    events: [],
  });
});
it('resolves a reference to a saved limit without needing the previous transcript', async () => {
  const load = vi.fn(async () => [product]);
  const budget = { amount: 300000, currency: 'NGN', exclusive: true };
  const result = await buildFastCatalogReply(
    ['Show me phones within my budget'],
    categories,
    load,
    'NGN',
    budget
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: 300000, exclusiveMaxPrice: true })
  );
  expect(result?.searchBudget).toEqual(budget);
});
it('honours a stricter reference against a saved inclusive cap', async () => {
  const load = vi.fn(async () => [product]);
  const result = await buildFastCatalogReply(
    ['Show me phones under my budget'],
    categories,
    load,
    'NGN',
    { amount: 300000, currency: 'NGN', exclusive: false }
  );
  expect(result?.searchBudget).toMatchObject({
    amount: 300000,
    exclusive: true,
  });
});

it.each([
  ['gaming', 300000, true],
  ['gaming under ₦450000', 450000, true],
  ['camera at most ₦200000', 200000, false],
] as const)('uses a saved ceiling ahead of older prose but behind a new amount for %s', async (latest, amount, exclusive) => {
  const load = vi.fn(async () => []);
  const result = await buildFastCatalogReply(
    ['Show me phones under ₦600000', latest],
    categories,
    load,
    'NGN',
    { amount: 300000, exclusive: true, currency: 'NGN' }
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: amount, exclusiveMaxPrice: exclusive })
  );
  expect(result?.searchBudget).toEqual({ amount, currency: 'NGN', exclusive });
});
