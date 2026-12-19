import { expect, it, vi } from 'vitest';
import {
  createQueryMock,
  handleSearchProducts,
  mocks,
  OGABASSEY_MERCHANT_ID,
} from './chat-catalog-handlers.test-support';

it('keeps a higher parent price eligible for separate option verification', async () => {
  const query = createQueryMock({
    data: [
      { id: 'phone', name: 'iPhone 16', price: 550000, has_variants: true },
    ],
    error: null,
  });
  const rpc = vi.fn().mockResolvedValue({
    data: [
      {
        product_id: 'phone',
        total_count: 1,
        effective_price: 500000,
        matched_variant_id: 'option',
      },
    ],
    error: null,
  });
  mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query), rpc });

  const result = await handleSearchProducts(
    { query: 'iphone 16', maxPrice: 500000 },
    { merchantId: OGABASSEY_MERCHANT_ID },
    undefined,
    'ranked-option-price'
  );

  expect(rpc).toHaveBeenCalledWith(
    'search_storefront_products_refined',
    expect.objectContaining({
      search_query: 'iphone 16',
      max_price_filter: 500000,
      merchant_id_param: OGABASSEY_MERCHANT_ID,
    })
  );
  expect(query.lte).not.toHaveBeenCalled();
  expect(result.products).toMatchObject([{ id: 'phone', price: 550000 }]);
});
it.each([
  false,
  true,
])('treats a null tracking setting as unmanaged for variant parent %s', async (has_variants) => {
  const row = {
    id: 'item',
    name: 'Dress',
    price: 100,
    stock: 0,
    stock_quantity: 0,
    manage_stock: null,
    has_variants,
    status: 'active',
    images: [],
  };
  const query = createQueryMock({ data: [row], error: null });
  mocks.createPublicClient.mockReturnValue({
    from: () => query,
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  });
  const { products } = await handleSearchProducts(
    { query: '' },
    { merchantId: OGABASSEY_MERCHANT_ID }
  );
  expect(products[0]).toMatchObject({ manage_stock: false, stock: null });
});
