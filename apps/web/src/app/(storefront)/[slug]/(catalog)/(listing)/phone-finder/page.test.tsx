import { expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => ({ id: 'merchant', slug: 'ogabassey' }),
  getCachedCategoryPageData: async () => ({
    products: [
      {
        id: 'a',
        slug: 'hot',
        name: 'Hot',
        has_variants: true,
        manage_stock: false,
        price: 120,
        condition: 'new',
        variant_model: 'sku_matrix',
      },
      {
        id: 'b',
        slug: 'pro',
        name: 'Pro',
        has_condition_offers: true,
        price: 150,
        manage_stock: false,
        condition: 'new',
      },
    ],
  }),
  getPublicProductVariantsByProductIds: async () => ({
    a: [
      {
        id: 'v',
        product_id: 'a',
        attributes: { storage_capacity: '256GB', ram_options: '8GB' },
        price_override: 123,
        condition: 'new',
        stock_quantity: 0,
      },
    ],
  }),
}));
vi.mock('@/lib/storefront-published', () => ({
  isStorefrontUnpublished: () => false,
}));
it('projects variant capacities and omits unresolved offer families', async () => {
  const tree = Page({
    params: Promise.resolve({ slug: 'ogabassey' }),
    searchParams: Promise.resolve({ compare: 'pick' }),
  });
  const catalog = tree.props.children;
  const result = await catalog.type(catalog.props);
  expect(result.props.phones).toEqual([
    expect.objectContaining({ id: 'v', storage: 256, ram: 8, price: 123 }),
  ]);
  expect(result.props.startPicking).toBe(true);
});
