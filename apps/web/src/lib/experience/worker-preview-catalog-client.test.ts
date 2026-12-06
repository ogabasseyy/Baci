// @vitest-environment node
import type { PublicBootstrap } from '@baci/shared/experience';
import { describe, expect, it } from 'vitest';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { rewriteWorkerPreviewAssetUrls } from './worker-preview-launch';

describe('worker-preview-catalog-client and asset/origin helpers', () => {
  it('preserves explicit sold-out product availability and supports SKU + category-qualified lookups', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const bootstrap = {
      currency: 'NGN',
      capabilities: ['catalog.read'],
      route: {
        epoch: 1,
        routeId: 'product',
        canonicalPath: '/collections/phones/products/orbit-sold-out',
        params: { category: 'phones', productSlug: 'orbit-sold-out' },
        publicDataRevision: '1:1',
      },
      catalog: {
        revision: '1:1',
        products: [
          {
            id: 'prod-sold-out',
            slug: 'orbit-sold-out',
            sku: 'SKU-ORBIT-001',
            brand: 'Orbit',
            condition: 'new',
            canonicalPath: '/phones/orbit-sold-out',
            name: 'Orbit Sold Out Edition',
            price: 750000,
            currency: 'NGN',
            available: false,
            image: { assetId: 'hero-orbit', alt: 'Orbit Hero Image' },
            variants: [],
          },
          ...Array.from({ length: 54 }, (_, idx) => ({
            id: `prod-extra-${idx}`,
            slug: `orbit-extra-${idx}`,
            canonicalPath: `/phones/orbit-extra-${idx}`,
            name: `Orbit Extra ${idx}`,
            price: 100000,
            currency: 'NGN',
            available: true,
            image: null,
            variants: [],
          })),
        ],
      },
    } as unknown as PublicBootstrap;

    const client = createBootstrapEdgeCatalogClient(merchantId, bootstrap);
    const bySku = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: merchantId,
      p_sku: 'SKU-ORBIT-001',
      p_category_slug: 'phones',
    });
    expect(bySku.error).toBeNull();
    expect(bySku.data).toMatchObject({
      product: {
        id: 'prod-sold-out',
        sku: 'SKU-ORBIT-001',
        brand: 'Orbit',
        categorySlug: 'phones',
        available: false,
        inStock: false,
        image: { assetId: 'hero-orbit', alt: 'Orbit Hero Image' },
      },
    });

    const page1 = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: merchantId,
      p_limit: 12,
      p_page: 1,
    });
    const page1Data = page1.data as {
      products: { image: unknown }[];
      facets: { totalMatches: number };
    };
    expect(page1Data.products).toHaveLength(12);
    expect(page1Data.products[0]?.image).toEqual({
      assetId: 'hero-orbit',
      alt: 'Orbit Hero Image',
    });
    expect(page1Data.facets.totalMatches).toBe(55);

    const page5 = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: merchantId,
      p_limit: 12,
      p_page: 5,
    });
    expect((page5.data as { products: unknown[] }).products).toHaveLength(7);

    const wrongCategory = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: merchantId,
      p_product_slug: 'orbit-sold-out',
      p_category_slug: 'laptops',
    });
    expect(wrongCategory.data).toMatchObject({ product: null });
  });

  it('rewrites complete asset URLs in a single pass without corrupting shared prefixes', () => {
    const digest = 'a'.repeat(64);
    const html = [
      '<img src="/assets/logo" alt="a" />',
      '<img src="/assets/logo-dark" alt="b" />',
      `<img src="/published/orbit-gadgets/${digest}/assets/logo-dark" alt="c" />`,
    ].join('');
    const out = rewriteWorkerPreviewAssetUrls(html, 'orbit-gadgets', digest, {
      logo: 'https://output.baci-runtime.test/resource/t1/assets/logo',
      'logo-dark':
        'https://output.baci-runtime.test/resource/t2/assets/logo-dark',
    });
    expect(out).toBe(
      [
        '<img src="https://output.baci-runtime.test/resource/t1/assets/logo" alt="a" />',
        '<img src="https://output.baci-runtime.test/resource/t2/assets/logo-dark" alt="b" />',
        '<img src="https://output.baci-runtime.test/resource/t2/assets/logo-dark" alt="c" />',
      ].join('')
    );
  });
});
