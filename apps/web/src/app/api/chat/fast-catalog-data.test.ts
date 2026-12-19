import { expect, it, vi } from 'vitest';
import {
  intent,
  loadFastCatalogProducts,
  mocks,
  row,
} from './fast-catalog-data.test-support';

it('limits ranked results to the resolved merchant and requested category', async () => {
  const products = await loadFastCatalogProducts('merchant-1', intent);
  expect(products.map((product) => product.name)).toEqual(['iPhone 16']);
  expect(mocks.ranked).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: 'merchant-1',
      filters: { categoryId: 'phones' },
      query: 'iPhone 16',
    })
  );
  expect(mocks.query.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
  expect(mocks.query.eq).toHaveBeenCalledWith('category_id', 'phones');
  expect(mocks.query.eq).toHaveBeenCalledWith('status', 'active');
});

it('keeps nullable legacy stock tracking unmanaged', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [
      {
        ...row,
        manage_stock: null,
        has_variants: null,
        has_condition_offers: null,
        variant_model: null,
      },
    ],
    error: null,
  });
  const products = await loadFastCatalogProducts('merchant-1', intent);
  expect(products).toHaveLength(1);
  expect(products[0].manage_stock).toBe(false);
  mocks.query.limit.mockResolvedValue({
    data: [
      {
        ...row,
        manage_stock: null,
        has_variants: null,
        has_condition_offers: null,
        variant_model: null,
        stock_quantity: 0,
        stock: 9,
      },
    ],
    error: null,
  });
  expect(await loadFastCatalogProducts('merchant-1', intent)).toMatchObject([
    { manage_stock: false },
  ]);
});

it('uses a simple phone parent SIM specification for WiFi-only matching', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [{ ...row, product_key_specs: { sim_type: 'Wi-Fi Only' } }],
    error: null,
  });
  expect(await loadFastCatalogProducts('merchant-1', intent)).toEqual([]);
  expect(
    await loadFastCatalogProducts('merchant-1', { ...intent, wifiOnly: true })
  ).toHaveLength(1);
});

it('rejects unexpected rows from another merchant or category', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [
      { ...row, id: 'other-merchant', merchant_id: 'other' },
      { ...row, id: 'chair', category_id: 'gaming', name: 'Gaming chair' },
    ],
    error: null,
  });
  expect(await loadFastCatalogProducts('merchant-1', intent)).toEqual([]);
});

it.each([
  2,
  null,
])('withholds a quote unless the complete option count is known (%s)', async (count) => {
  mocks.query.limit.mockResolvedValue({
    data: [{ ...row, has_variants: true, variant_model: 'sku_matrix' }],
    error: null,
  });
  mocks.rpc.mockResolvedValueOnce({
    count,
    data: [
      {
        id: 'one',
        product_id: 'p1',
        stock_quantity: 1,
        price_override: 125000,
      },
    ],
    error: null,
  });
  if (count)
    mocks.rpc.mockReturnValueOnce({
      range: vi.fn().mockResolvedValue({ count, data: [], error: null }),
    });
  await expect(loadFastCatalogProducts('merchant-1', intent)).rejects.toThrow(
    'Catalog options incomplete'
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    'get_storefront_product_variants',
    { p_product_ids: ['p1'] },
    { count: 'exact' }
  );
});

it.each([
  'complete',
  'duplicate',
  'changed',
  'malformed',
] as const)('reads an entire capped SKU result before deciding availability (%s)', async (outcome) => {
  mocks.query.limit.mockResolvedValue({
    data: [
      {
        ...row,
        has_variants: true,
        variant_model: 'sku_matrix',
        manage_stock: true,
      },
    ],
    error: null,
  });
  const variant = {
    id: 'first',
    product_id: 'p1',
    stock_quantity: 0,
    price_override: 125000,
  };
  const range = vi.fn().mockResolvedValue({
    count: outcome === 'changed' ? 3 : 2,
    data: [
      {
        ...variant,
        id: outcome === 'duplicate' ? 'first' : 'last',
        stock_quantity: outcome === 'malformed' ? 'broken' : 2,
      },
    ],
    error: null,
  });
  mocks.rpc
    .mockResolvedValueOnce({ count: 2, data: [variant], error: null })
    .mockReturnValueOnce({ range });
  const request = loadFastCatalogProducts('merchant-1', intent);
  if (outcome === 'complete') await expect(request).resolves.toHaveLength(1);
  else await expect(request).rejects.toThrow();
  expect(range).toHaveBeenCalledWith(1, 1);
});

it('rejects a partially readable inventory before reporting availability', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [{ ...row, has_variants: true, variant_model: 'sku_matrix' }],
    error: null,
  });
  mocks.rpc.mockResolvedValue({
    count: 2,
    data: [
      { id: 'one', product_id: 'p1', stock_quantity: 0 },
      { id: 'two', product_id: 'p1', stock_quantity: 'broken' },
    ],
    error: null,
  });
  await expect(loadFastCatalogProducts('merchant-1', intent)).rejects.toThrow();
});
