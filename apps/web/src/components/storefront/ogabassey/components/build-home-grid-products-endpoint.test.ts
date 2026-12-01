import { describe, expect, it } from 'vitest';
import { buildHomeGridProductsEndpoint } from './build-home-grid-products-endpoint';

describe('buildHomeGridProductsEndpoint', () => {
  it('uses ids lookup on /api/storefront/products without has_images when remaining IDs are provided', () => {
    const url = buildHomeGridProductsEndpoint({
      ids: ['id-9', 'id-10'],
      limit: 16,
      merchantId: '11111111-1111-4111-8111-111111111111',
      sort: 'price-desc',
      storeSlug: 'ogabassey',
    });

    expect(url).toBe(
      '/api/storefront/products?compact=true&merchant_id=11111111-1111-4111-8111-111111111111&ids=id-9%2Cid-10'
    );
    expect(url).not.toContain('has_images');
  });

  it('uses sort and omits has_images when merchantId is a valid UUID without ids', () => {
    const url = buildHomeGridProductsEndpoint({
      limit: 32,
      merchantId: '11111111-1111-4111-8111-111111111111',
      sort: 'price-desc',
      storeSlug: 'ogabassey',
    });

    expect(url).toBe(
      '/api/storefront/products?limit=32&compact=true&sort=price-desc&merchant_id=11111111-1111-4111-8111-111111111111'
    );
    expect(url).not.toContain('has_images');
  });

  it('falls back to /api/storefront/[slug]/products without has_images when merchantId is missing or non-UUID', () => {
    const url = buildHomeGridProductsEndpoint({
      limit: 80,
      merchantId: 'ogabassey-preview',
      storeSlug: 'ogabassey',
    });

    expect(url).toBe('/api/storefront/ogabassey/products?limit=50&compact=true');
  });

  it('returns null when neither merchantId nor storeSlug is provided', () => {
    expect(buildHomeGridProductsEndpoint({ limit: 24 })).toBeNull();
  });
});
