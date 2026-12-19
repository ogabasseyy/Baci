import { expect, it, vi } from 'vitest';
import {
  createQueryMock,
  handleSearchProducts,
  mocks,
  OGABASSEY_MERCHANT_ID,
} from './chat-tool-handlers.test-support';

it('searches active products across names, descriptions, brands, and categories with price filters', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 1,
    didYouMean: null,
    productIds: ['macbook-air-m4'],
    query: 'laptop',
  });
  const query = createQueryMock({
    data: [
      {
        id: 'macbook-air-m4',
        name: '15" MacBook Air M4 (2025)',
        price: 1_265_000,
        description: 'Apple laptop',
        brand: 'Apple',
        category: 'Laptops',
        images: [{ url: 'https://cdn.example.com/macbook.jpg' }],
        stock_quantity: 3,
        stock: 3,
        status: 'active',
      },
    ],
    error: null,
  });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleSearchProducts({
    query: 'laptop',
    minPrice: 1_200_000,
    maxPrice: 1_400_000,
  });

  expect(query.eq).toHaveBeenCalledWith('merchant_id', OGABASSEY_MERCHANT_ID);
  expect(query.eq).toHaveBeenCalledWith('status', 'active');
  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      filters: expect.objectContaining({
        maxPrice: 1_400_000,
        minPrice: 1_200_000,
      }),
      limit: 10,
      merchantId: OGABASSEY_MERCHANT_ID,
      query: 'laptop',
    })
  );
  expect(query.in).toHaveBeenCalledWith('id', ['macbook-air-m4']);
  expect(query.or).not.toHaveBeenCalled();
  expect(query.gte).toHaveBeenCalledWith('price', 1_200_000);
  expect(query.lte).toHaveBeenCalledWith('price', 1_400_000);
  expect(result).toEqual({
    products: [
      {
        id: 'macbook-air-m4',
        name: '15" MacBook Air M4 (2025)',
        price: 1_265_000,
        description: 'Apple laptop',
        brand: 'Apple',
        category: 'Laptops',
        image_url: 'https://cdn.example.com/macbook.jpg',
        stock: 3,
        status: 'active',
      },
    ],
    total: 1,
  });
});

it('uses optional category as an additional search term instead of a hard AND filter', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 0,
    didYouMean: null,
    productIds: [],
    query: 'MacBook Laptops',
  });
  const query = createQueryMock({ data: [], error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  await handleSearchProducts({
    query: 'MacBook',
    category: 'Laptops',
    minPrice: 1_200_000,
    maxPrice: 1_400_000,
  });

  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: OGABASSEY_MERCHANT_ID,
      query: 'MacBook Laptops',
    })
  );
  expect(query.or).not.toHaveBeenCalled();
  expect(query.ilike).not.toHaveBeenCalled();
});

it('searches by category when no free-text query is provided', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 0,
    didYouMean: null,
    productIds: [],
    query: 'Laptops',
  });
  const query = createQueryMock({ data: [], error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  await handleSearchProducts({
    query: '',
    category: 'Laptops',
    minPrice: 1_200_000,
    maxPrice: 1_400_000,
  });

  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: OGABASSEY_MERCHANT_ID,
      query: 'Laptops',
    })
  );
  expect(query.or).not.toHaveBeenCalled();
});

it('routes chat product search through shared ranked search and preserves ranked hydration order', async () => {
  mocks.searchStorefrontProducts.mockResolvedValue({
    count: 2,
    didYouMean: null,
    productIds: ['iphone-16-pro', 'iphone-x'],
    query: 'iphnoe',
  });
  const query = createQueryMock({
    count: 2,
    data: [
      {
        id: 'iphone-x',
        name: 'iPhone X',
        price: 240_000,
        description: 'Used iPhone',
        brand: 'Apple',
        category: 'Phones',
        images: [{ url: 'https://cdn.example.com/iphone-x.jpg' }],
        stock: 2,
        status: 'active',
      },
      {
        id: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1_200_000,
        description: 'New iPhone',
        brand: 'Apple',
        category: 'Phones',
        images: [{ url: 'https://cdn.example.com/iphone-16-pro.jpg' }],
        stock: 5,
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
    query: 'iphnoe',
    minPrice: 100_000,
    maxPrice: 1_500_000,
  });

  expect(mocks.searchStorefrontProducts).toHaveBeenCalledWith(
    expect.objectContaining({
      filters: expect.objectContaining({
        maxPrice: 1_500_000,
        minPrice: 100_000,
      }),
      limit: 10,
      merchantId: OGABASSEY_MERCHANT_ID,
      query: 'iphnoe',
    })
  );
  expect(query.in).toHaveBeenCalledWith('id', ['iphone-16-pro', 'iphone-x']);
  expect(query.or).not.toHaveBeenCalled();
  expect(result.products.map((product) => product.id)).toEqual([
    'iphone-16-pro',
    'iphone-x',
  ]);
  expect(result.total).toBe(2);
});
