import { expect, it, vi } from 'vitest';
import {
  createAiSdkAgenticChatTools,
  mocks,
} from './chat-tool-runtime.test-support';

it('enforces a local ceiling before the model and cards see any catalog tool output', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('local', {
    onToolResult,
    limit: { amount: 300000, exclusive: true },
  });
  const products = [
    { id: 'inside', status: 'active', stock: 2, price: 200000 },
    { id: 'outside', status: 'active', stock: 2, price: 300000 },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({ products, total: 2 });
  mocks.handleGetProductDetails.mockResolvedValueOnce(products[1]);
  mocks.handleGetRecommendations.mockResolvedValueOnce(products);
  const result = await tools.searchProducts.execute({
    query: 'phone',
    maxPrice: 600000,
  });
  expect(JSON.parse(result)).toEqual({ products: [products[0]], total: 1 });
  expect(mocks.handleSearchProducts).toHaveBeenCalledWith(
    {
      query: 'phone',
      maxPrice: 300000 * (1 - Number.EPSILON),
    },
    undefined,
    undefined,
    'ranked-option-price'
  );
  expect(
    await tools.getProductDetails.execute({ productId: 'outside' })
  ).not.toContain('outside');
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        type: 'upsell',
        productId: 'inside',
      })
    )
  ).toEqual([products[0]]);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toContain('outside');
});
it('does not present a different configuration or a variant parent as an exact offer', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('local', {
    onToolResult,
    selection: { colors: ['blue'], conditions: ['used'], storage: [256] },
  });
  const item = {
    id: 'ok',
    status: 'active',
    stock: 2,
    name: 'iPhone 13 Blue 256GB',
    price: 100,
    condition: 'used',
  };
  const products = [
    item,
    { ...item, id: 'red', name: 'iPhone 13 Red 256GB' },
    { ...item, id: 'small', name: 'iPhone 13 Blue 128GB' },
    { ...item, id: 'wrong', condition: 'new' },
    { ...item, id: 'parent', has_variants: true },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products,
    total: products.length,
  });
  const result = await tools.searchProducts.execute({ query: 'phone' });
  expect(JSON.parse(result)).toEqual({ products: [item], total: 1 });
  expect(onToolResult).toHaveBeenCalledWith('searchProducts', {
    products: [item],
    total: 1,
  });
});
it('binds a private candidate to the matching merchant catalogue search and results', async () => {
  const tools = createAiSdkAgenticChatTools('local', { models: ['iphone 13'] });
  const phone = {
    id: 'ok',
    status: 'active',
    stock: 2,
    name: 'iPhone 13 Blue 256GB',
    price: 100,
  };
  const products = [
    phone,
    { ...phone, id: 'other', name: 'iPhone 13 Pro' },
    { ...phone, id: 'case', name: 'iPhone 13 case' },
    { ...phone, id: 'spares', name: 'Replacement Battery for iPhone 13' },
    { ...phone, id: 'screen', name: 'iPhone 13 Replacement Screen' },
    { ...phone, id: 'label', name: 'iPhone 13', category: 'Accessories' },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products,
    total: products.length,
  });
  const result = await tools.searchProducts.execute({ query: 'Candidate 1' });
  expect(mocks.handleSearchProducts).toHaveBeenCalledWith(
    {
      query: 'iphone 13',
    },
    undefined,
    undefined,
    'ranked-option-price'
  );
  expect(JSON.parse(result)).toEqual({ products: [phone], total: 1 });
});
it('checks the minimum payable cost at and either side of a spending limit', async () => {
  const { eligibleListing } = await import('./eligible-listing');
  const candidate = {
    name: 'Linen shirt',
    id: '123',
    price: 38000,
    minimum_order_quantity: 2,
    brand: null,
    category: null,
    status: 'active',
    stock: 3,
    description: null,
    image_url: null,
  };
  for (const [amount, exclusive, expected] of [
    [50000, false, false],
    [76000, true, false],
    [76000, false, true],
    [77000, true, true],
  ] as const)
    expect(eligibleListing({ limit: { amount, exclusive } })(candidate)).toBe(
      expected
    );
});

it('uses one validated offer for recovery search, details, recommendations and presentation', async () => {
  const onToolResult = vi.fn();
  const options = {
    limit: { amount: 300000, exclusive: true },
    onToolResult,
    selection: { storage: [128], conditions: [], colors: ['blue'] },
  };
  const tools = createAiSdkAgenticChatTools('public', options);
  const row = {
    id: 'valid',
    name: 'Phone',
    image_url: 'https://example.org/red.png',
    status: 'active',
    has_variants: true,
    manage_stock: true,
    stock: 0,
    price: 400000,
  };
  const bad = { ...row, id: 'unaffordable', price: 1000, stock: 20 };
  const offer = {
    id: 'a',
    product_id: 'valid',
    primary_image: 'https://example.org/blue.png',
    attributes: { Colour: 'Blue', Storage: '128 GB' },
    price_override: 250000,
    stock_quantity: 2,
  };
  const other = {
    ...offer,
    id: 'b',
    product_id: 'unaffordable',
    price_override: 310000,
  };
  mocks.rpc
    .mockResolvedValueOnce({ count: 2, data: [offer, other], error: null })
    .mockResolvedValueOnce({ count: 1, data: [offer], error: null })
    .mockResolvedValueOnce({ count: 2, data: [other, offer], error: null });
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row, bad],
    total: 2,
  });
  mocks.handleGetProductDetails.mockResolvedValueOnce(row);
  mocks.handleGetRecommendations.mockResolvedValueOnce([bad, row]);
  const expected = {
    ...row,
    image_url: offer.primary_image,
    price: 250000,
    stock: 2,
  };
  const found = JSON.parse(
    await tools.searchProducts.execute({ query: 'Phone' })
  );
  expect(found).toEqual({ products: [expected], total: 1 });
  expect(
    JSON.parse(await tools.getProductDetails.execute({ productId: row.id }))
  ).toEqual(expected);
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        productId: 'another',
        type: 'upsell',
      })
    )
  ).toEqual([expected]);
  expect(mocks.handleGetRecommendations).toHaveBeenCalledWith(
    { productId: 'another', type: 'upsell' },
    undefined,
    undefined,
    'throw'
  );
  expect(onToolResult).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toContain('unaffordable');
  mocks.rpc.mockResolvedValueOnce({
    data: null,
    error: new Error('inventory unavailable'),
  });
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row],
    total: 1,
  });
  await expect(
    tools.searchProducts.execute({ query: 'Phone' })
  ).rejects.toThrow('Catalog options unavailable');
  expect(onToolResult).toHaveBeenCalledTimes(3);
});
