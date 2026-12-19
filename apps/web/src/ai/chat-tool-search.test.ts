import { expect, it, vi } from 'vitest';
import {
  createQueryMock,
  handleGetProductDetails,
  handleSearchProducts,
  mocks,
  OGABASSEY_MERCHANT_ID,
} from './chat-tool-handlers.test-support';

it('sanitizes PostgREST separator characters before ranked chat search', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 1,
    didYouMean: null,
    productIds: ['iphone-case'],
    query: 'iphone casecover',
  });
  const query = createQueryMock({
    data: [
      {
        id: 'iphone-case',
        name: 'iPhone Case',
        price: 25_000,
        description: 'Protective case',
        brand: 'Apple',
        category: 'Accessories',
        images: [{ url: 'https://cdn.example.com/case.jpg' }],
        stock: 7,
        status: 'active',
      },
    ],
    error: null,
  });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  });

  const result = await handleSearchProducts({
    query: 'iphone, case|cover();\\',
  });

  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      query: 'iphone casecover',
    })
  );
  expect(query.or).not.toHaveBeenCalled();
  expect(query.ilike).not.toHaveBeenCalled();
  expect(result.products).toHaveLength(1);
  expect(result.products[0]?.id).toBe('iphone-case');
  expect(result.total).toBe(1);
});

it('uses category text as the ranked search query when no free-text query is provided', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 0,
    didYouMean: null,
    productIds: [],
    query: 'Laptops',
  });
  const query = createQueryMock({ data: [], error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  });

  const result = await handleSearchProducts({
    query: '',
    category: 'Laptops',
  });

  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: OGABASSEY_MERCHANT_ID,
      query: 'Laptops',
    })
  );
  expect(query.or).not.toHaveBeenCalled();
  expect(result).toEqual({ products: [], total: 0 });
});

it('surfaces ranked search failures instead of treating them as an empty catalog', async () => {
  mocks.searchStorefrontProducts.mockRejectedValueOnce(
    new Error('search rpc unavailable')
  );
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  });

  await expect(handleSearchProducts({ query: 'iphone' })).rejects.toThrow(
    'Catalog search temporarily unavailable'
  );
});

it('returns null when scoped product details are missing', async () => {
  const query = createQueryMock({ data: null, error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleGetProductDetails({ productId: 'product-1' });

  expect(result).toBeNull();
});

it('returns null when product detail lookup fails', async () => {
  const query = createQueryMock({
    data: null,
    error: new Error('database unavailable'),
  });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleGetProductDetails({ productId: 'product-1' });

  expect(result).toBeNull();
});

it('returns null when product detail lookup rejects', async () => {
  const query = createQueryMock();
  query.maybeSingle.mockRejectedValueOnce(new Error('network unavailable'));
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleGetProductDetails({ productId: 'product-1' });

  expect(result).toBeNull();
});
