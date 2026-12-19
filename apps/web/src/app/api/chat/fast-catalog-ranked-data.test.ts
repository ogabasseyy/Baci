import { expect, it } from 'vitest';
import {
  intent,
  loadFastCatalogProducts,
  mocks,
  row,
} from './fast-catalog-data.test-support';

it('fails closed when the variant lookup fails', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [{ ...row, has_variants: true, variant_model: 'sku_matrix' }],
    error: null,
  });
  mocks.rpc.mockResolvedValue({
    data: null,
    error: { message: 'unavailable' },
  });
  await expect(loadFastCatalogProducts('merchant-1', intent)).rejects.toThrow();
});

it('only suggests products the catalog marks for the requested use case', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [
      { ...row, product_key_specs: { recommended_for: ['premium gaming'] } },
      {
        ...row,
        id: 'p2',
        name: 'Basic phone',
        product_key_specs: { recommended_for: ['business'] },
      },
    ],
    error: null,
  });
  const products = await loadFastCatalogProducts('merchant-1', {
    ...intent,
    query: '',
    preference: 'gaming',
  });
  expect(products.map((product) => product.name)).toEqual(['iPhone 16']);
});

it('does not treat missing or malformed catalog tags as recommendations', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [
      { ...row, product_key_specs: null },
      { ...row, id: 'p2', product_key_specs: { recommended_for: 'gaming' } },
      {
        ...row,
        id: 'p3',
        product_key_specs: [{ recommended_for: ['photography'] }],
      },
    ],
    error: null,
  });
  expect(
    await loadFastCatalogProducts('merchant-1', {
      ...intent,
      query: '',
      preference: 'gaming',
    })
  ).toEqual([]);
  expect(
    (
      await loadFastCatalogProducts('merchant-1', {
        ...intent,
        query: '',
        preference: 'camera',
      })
    ).map((p) => p.id)
  ).toEqual(['p3']);
});

it('rejects a row outside the ranked search result even if its tenant matches', async () => {
  mocks.query.limit.mockResolvedValue({
    data: [{ ...row, id: 'unexpected' }],
    error: null,
  });
  expect(await loadFastCatalogProducts('merchant-1', intent)).toEqual([]);
});

it('does not broaden a named model to a different model returned by search', async () => {
  mocks.ranked.mockResolvedValue({
    productIds: ['p1', 'p2'],
    count: 2,
    didYouMean: null,
    query: 'iPhone 16 Pro',
  });
  mocks.query.limit.mockResolvedValue({
    data: [
      { ...row, name: 'iPhone 16 Pro' },
      { ...row, id: 'p2', name: 'iPhone 16' },
    ],
    error: null,
  });
  expect(
    (
      await loadFastCatalogProducts('merchant-1', {
        ...intent,
        query: 'iPhone 16 Pro',
      })
    ).map((p) => p.name)
  ).toEqual(['iPhone 16 Pro']);
});

it('searches named products across the merchant catalog while recognizing phone families', async () => {
  mocks.ranked.mockResolvedValue({
    productIds: ['p1', 'p2'],
    count: 2,
    didYouMean: null,
    query: 'Apple',
  });
  mocks.query.limit.mockResolvedValue({
    data: [
      { ...row, has_variants: true, variant_model: 'sku_matrix' },
      { ...row, id: 'p2', name: 'Apple AirPods', category_id: 'audio' },
    ],
    error: null,
  });
  mocks.rpc.mockResolvedValue({
    count: 1,
    data: [
      {
        id: 'v1',
        product_id: 'p1',
        attributes: { sim_type: 'Wi-Fi Only' },
        price_override: 100_000,
        stock_quantity: 1,
      },
    ],
    error: null,
  });
  expect(
    (
      await loadFastCatalogProducts('merchant-1', {
        ...intent,
        categoryId: undefined,
        query: 'Apple',
        isPhoneCategory: false,
        phoneCategoryIds: ['phones'],
      })
    ).map((p) => p.name)
  ).toEqual(['Apple AirPods']);
  expect(mocks.query.eq).not.toHaveBeenCalledWith(
    'category_id',
    expect.anything()
  );
});
