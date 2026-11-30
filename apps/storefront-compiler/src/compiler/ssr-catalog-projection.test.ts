import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildProductCanonicalPathSnippet } from './product-canonical-path-snippet';
import { buildSsrCatalogProjectionSnippet } from './ssr-catalog-projection';

describe('ssr-catalog-projection', () => {
  it('normalizes SSR product prices, requiresVariant, declared canonicalPath, and namespaces colliding declared asset IDs', () => {
    const ctx: Record<string, unknown> = {
      DECLARED_ROUTES: [{ path: '/products/:handle', view: 'product' }],
      ASSETS_MAP: {
        'hero-banner': '/assets/hero-banner',
        'catalog-product-p3': '/assets/declared-p3',
      },
      EMPTY_FACETS: { brands: [], conditions: [], totalMatches: 0 },
      isFiniteNumber: (v: unknown) =>
        typeof v === 'number' && Number.isFinite(v),
      Array,
      Object,
      Boolean,
      String,
    };
    vm.runInNewContext(
      `${buildProductCanonicalPathSnippet()}\n${buildSsrCatalogProjectionSnippet()}\nglobalThis.normProd = normalizeSsrCatalogProduct; globalThis.normFacets = normalizeSsrCatalogFacets;`,
      ctx
    );
    const normProd = ctx.normProd as (
      p: Record<string, unknown>
    ) => Record<string, unknown>;
    const projected = normProd({
      id: 'p1',
      slug: 'phone',
      name: 'Phone',
      priceNgn: 500000,
      canonicalPath: '/smartphones/phone',
      imageUrl: 'https://cdn.usebaci.com/p1.webp',
      image: { assetId: 'hero-banner', alt: 'Phone' },
      variants: [{ id: 'v1', label: '128GB', priceNgn: 500000, inStock: true }],
    });
    expect(projected.price).toBe(500000);
    expect(projected.canonicalPath).toBe('/products/phone');
    expect(projected.requiresVariant).toBe(true);
    expect((projected.image as { assetId: string }).assetId).toBe(
      'catalog-product-p1'
    );

    const urlOnly = normProd({
      id: 'p2',
      slug: 'laptop',
      name: 'Laptop',
      priceNgn: 900000,
      imageUrl: 'https://cdn.usebaci.com/p2.webp',
      imageAlt: 'Laptop Hero',
      variants: [],
    });
    expect(urlOnly.image).toEqual({
      assetId: 'catalog-product-p2',
      alt: 'Laptop Hero',
    });

    const targetAssets: Record<string, string> = {};
    const declaredBaseCollision = (
      normProd as (
        p: Record<string, unknown>,
        target?: Record<string, string>
      ) => Record<string, unknown>
    )(
      {
        id: 'p3',
        slug: 'watch',
        name: 'Watch',
        priceNgn: 200000,
        imageUrl: 'https://cdn.usebaci.com/p3-a.webp',
        variants: [],
      },
      targetAssets
    );
    const secondSameIdDiffUrl = (
      normProd as (
        p: Record<string, unknown>,
        target?: Record<string, string>
      ) => Record<string, unknown>
    )(
      {
        id: 'p3',
        slug: 'watch-2',
        name: 'Watch 2',
        priceNgn: 210000,
        imageUrl: 'https://cdn.usebaci.com/p3-b.webp',
        variants: [],
      },
      targetAssets
    );
    expect(declaredBaseCollision.image).toEqual({
      assetId: 'catalog:product:p3',
      alt: 'Watch',
    });
    expect(secondSameIdDiffUrl.image).toEqual({
      assetId: 'catalog:product:p3#2',
      alt: 'Watch 2',
    });
  });
});
