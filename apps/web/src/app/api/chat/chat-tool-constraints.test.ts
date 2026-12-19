import { expect, it, vi } from 'vitest';
import {
  createAiSdkAgenticChatTools,
  mocks,
} from './chat-tool-runtime.test-support';

it('applies a search price floor before choosing between variants', async () => {
  const tools = createAiSdkAgenticChatTools('read-only', {
    catalogTenant: { merchantId: 'merchant' },
  });
  const row = {
    id: 'item',
    status: 'active',
    name: 'Dress',
    price: 10000,
    has_variants: true,
    manage_stock: true,
    stock: 0,
  };
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row],
    total: 1,
  });
  mocks.rpc.mockResolvedValueOnce({
    count: 2,
    data: [10000, 30000].map((price) => ({
      id: String(price),
      product_id: 'item',
      price_override: price,
      stock_quantity: 2,
    })),
    error: null,
  });
  const result = JSON.parse(
    await tools.searchProducts.execute({
      query: 'Dress',
      minPrice: 20000,
      maxPrice: 40000,
    })
  );
  expect(result.products).toMatchObject([{ id: 'item', price: 30000 }]);
});
it('intersects trusted model search with both tool price bounds', async () => {
  const tools = createAiSdkAgenticChatTools('local', {
    models: ['iphone 13'],
    limit: { amount: 300000, exclusive: true },
  });
  const row = {
    id: 'phone',
    name: 'iPhone 13',
    status: 'active',
    has_variants: true,
    price: 100000,
    stock: 0,
    manage_stock: true,
  };
  const data = [100000, 250000, 300000].map((price) => ({
    id: String(price),
    product_id: 'phone',
    stock_quantity: 2,
    price_override: price,
  }));
  for (const [minPrice, maxPrice, expected] of [
    [200000, 265000, 250000],
    [260000, 500000, undefined],
    [120000, 180000, undefined],
  ] as const) {
    mocks.handleSearchProducts.mockResolvedValueOnce({
      products: [row],
      total: 1,
    });
    mocks.rpc.mockResolvedValueOnce({ count: data.length, data, error: null });
    const result = JSON.parse(
      await tools.searchProducts.execute({
        query: 'Candidate 1',
        minPrice,
        maxPrice,
      })
    );
    expect.soft(mocks.handleSearchProducts).toHaveBeenLastCalledWith(
      {
        query: 'iphone 13',
        minPrice,
        maxPrice: Math.min(maxPrice, 300000 * (1 - Number.EPSILON)),
      },
      undefined,
      undefined,
      'ranked-option-price'
    );
    expect.soft(result.products[0]?.price).toBe(expected);
  }
});
it.each([
  ['UK Used', 'used'],
  ['refurbished', 'open_box'],
])('matches canonical condition for %s', async (condition, expected) => {
  const { eligibleListing } = await import('./eligible-listing');
  const row = {
    name: 'Phone',
    id: 'phone',
    status: 'active',
    price: 1000,
    condition,
    stock: 1,
    brand: null,
    category: null,
    description: null,
    image_url: null,
  };
  expect(
    eligibleListing({
      selection: { conditions: [expected], storage: [], colors: [] },
    })(row)
  ).toBe(true);
});

it('gives each eligible comparison model a visible card after filtering and deduplication', async () => {
  const { createChatPresentationEventCollector } = await import(
    './create-chat-presentation-event-collector'
  );
  const collector = createChatPresentationEventCollector();
  const tools = createAiSdkAgenticChatTools('public', {
    models: ['iphone 12', 'iphone 13'],
    onToolResult: (name, result) => collector.capture(name, result),
  });
  const item = (i: number, name: string) => ({
    id: `eeeeeeee-3333-4333-8333-33333333333${i}`,
    status: 'active',
    name,
    price: 200000 + i,
    stock: 2,
    manage_stock: true,
    has_variants: false,
    category: 'Phones',
    slug: `item-${i}`,
    brand: 'Apple',
    description: null,
    image_url: null,
  });
  const first = Array.from({ length: 7 }, (_, i) => item(i, 'iPhone 12'));
  const second = item(7, 'iPhone 13');
  const excluded = { ...item(8, 'iPhone 13'), stock: 0 };
  mocks.handleSearchProducts
    .mockResolvedValueOnce({ products: first, total: first.length })
    .mockResolvedValueOnce({
      products: [first[0], excluded, second],
      total: 3,
    });
  const result = JSON.parse(
    await tools.searchProducts.execute({ query: 'both' })
  );
  expect(result.total).toBe(8);
  expect(result.products.slice(0, 2)).toEqual([first[0], second]);
  const cards = collector.getEvents().flatMap((e) => e.products);
  expect(cards.map((p) => p.name).slice(0, 2)).toEqual([
    'iPhone 12',
    'iPhone 13',
  ]);
  expect(new Set(cards.map((p) => p.id)).size).toBe(cards.length);
});

it('binds recovery results and visible cards to the resolved category across all tools', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('public', {
    category: 'laptops',
    catalogTenant: { merchantId: 'shop' },
    onToolResult,
  });
  const laptop = {
    id: 'laptop',
    name: 'ThinkPad T14',
    category: 'Business Laptops',
    status: 'active',
    price: 500000,
    stock: 1,
    has_variants: false,
  };
  const accessory = {
    ...laptop,
    id: 'case',
    name: 'ThinkPad Slim Sleeve',
    category: 'Laptop Accessories',
  };
  const unrelated = {
    ...laptop,
    id: 'tablet',
    name: 'Google Pixel Tablet',
    category: 'Tablets',
  };
  const products = [accessory, unrelated, laptop];
  mocks.handleSearchProducts.mockResolvedValueOnce({ products, total: 3 });
  mocks.handleGetProductDetails.mockResolvedValueOnce(accessory);
  mocks.handleGetRecommendations.mockResolvedValueOnce(products);
  expect(
    JSON.parse(await tools.searchProducts.execute({ query: 'laptops' }))
  ).toEqual({ products: [laptop], total: 1 });
  expect(
    JSON.parse(
      await tools.getProductDetails.execute({ productId: accessory.id })
    )
  ).toBeNull();
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        productId: laptop.id,
        type: 'upsell',
      })
    )
  ).toEqual([laptop]);
  expect(onToolResult).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toMatch(/Sleeve|Pixel/);
});

it('excludes the strict ceiling before limiting the ranked catalogue to ten', async () => {
  const tools = createAiSdkAgenticChatTools('local', {
    limit: { amount: 300000, exclusive: true },
  });
  const ranked = Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    status: 'active',
    stock: 2,
    price: index === 10 ? 299999.99 : 300000,
  }));
  mocks.handleSearchProducts.mockImplementationOnce(({ maxPrice }) => {
    const products = ranked.filter((p) => p.price <= maxPrice).slice(0, 10);
    return { products, total: products.length };
  });
  const result = await tools.searchProducts.execute({ query: 'phone' });
  expect(JSON.parse(result).products).toEqual([ranked[10]]);
});
