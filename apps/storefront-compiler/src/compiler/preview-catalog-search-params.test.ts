import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('preview-catalog dynamic search route parameters', () => {
  it('filters embedded preview catalog by keyword and custom search route parameters', () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/[type]', view: 'collection' },
        { path: '/products/[handle]', view: 'product' },
        { path: '/search/[keyword]', view: 'search' },
        { path: '/find/[slug]', view: 'search' },
      ],
      URL,
      URLSearchParams,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentMergeSnippet()}\nglobalThis.resolveRoute = resolvePreviewRoutePayload; globalThis.queryPreview = queryEmbeddedPreviewCatalog; globalThis.normProd = normalizeHostBootstrapProduct;`,
      ctx
    );

    const resolveRoute = ctx.resolveRoute as (
      init: unknown,
      target: string,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => {
      status: string;
      value: { view: string; products: Array<{ slug: string }> };
    };

    const initialProps = {
      workerOrigin: null,
      publicDataRevision: '1:1',
      previewCatalog: {
        revision: '1:1',
        products: [
          {
            id: 'p1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            brand: 'Orbit',
            categorySlug: 'phones',
            shortSpecs: 'Flagship handset summary',
            description: `${'x'.repeat(280)} periscope-telephoto-sensor`,
            price: 850000,
            available: true,
            variants: [],
          },
          {
            id: 'p2',
            slug: 'orbit-buds',
            name: 'Orbit Buds',
            brand: 'AudioLab',
            categorySlug: 'audio',
            price: 120000,
            available: true,
            variants: [],
          },
        ],
      },
    };

    const byKeyword = resolveRoute(
      initialProps,
      '/search/phone',
      null,
      {},
      new Map()
    );
    expect(byKeyword.value.view).toBe('search');
    expect(byKeyword.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const byCustomParam = resolveRoute(
      initialProps,
      '/find/audiolab',
      null,
      {},
      new Map()
    );
    expect(byCustomParam.value.view).toBe('search');
    expect(byCustomParam.value.products.map((p) => p.slug)).toEqual([
      'orbit-buds',
    ]);

    const byCustomCollectionParam = resolveRoute(
      initialProps,
      '/collections/phones',
      null,
      {},
      new Map()
    );
    expect(byCustomCollectionParam.value.view).toBe('collection');
    expect(byCustomCollectionParam.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const missingCollectionWithBrand = resolveRoute(
      initialProps,
      '/collections/laptops?brand=Orbit',
      null,
      {},
      new Map()
    );
    expect(missingCollectionWithBrand.value.view).toBe('not_found');

    // Preserves embedded catalog rows beyond 100-product capped host bootstrap (e.g. page 5 of 150 products)
    const full150 = Array.from({ length: 150 }, (_, idx) => ({
      id: `item-${idx + 1}`,
      slug: `slug-${idx + 1}`,
      name: `Device ${idx + 1}`,
      brand: 'Orbit',
      categorySlug: 'phones',
      price: 10000 + idx,
      priceNgn: 10000 + idx,
      available: true,
      inStock: true,
      variants: [],
    }));
    ctx.lastHostBootstrap = {
      route: {
        epoch: 2,
        routeId: 'collection',
        canonicalPath: '/collections/all',
        params: { type: 'all' },
        publicDataRevision: '2:1',
      },
      catalog: {
        revision: '2:1',
        products: full150.slice(0, 100).map((p) => ({
          id: p.id,
          slug: p.slug,
          name: p.name,
          price: p.price + 50,
          available: true,
          variants: [],
        })),
      },
    };
    const cappedPage5 = resolveRoute(
      {
        workerOrigin: null,
        publicDataRevision: '2:1',
        previewCatalog: { revision: '2:1', products: full150 },
      },
      '/collections/all?page=5',
      null,
      {},
      new Map()
    ) as unknown as {
      value: {
        view: string;
        products: Array<{ id: string; price: number }>;
        facets: { totalMatches: number };
      };
    };
    expect(cappedPage5.value.view).toBe('collection');
    expect(cappedPage5.value.products).toHaveLength(24);
    expect(cappedPage5.value.facets.totalMatches).toBe(150);
    // Items 97..100 carry live host price overlay (+50), while items 101..120 come from preserved embedded rows
    expect(cappedPage5.value.products[0]).toMatchObject({
      id: 'item-97',
      price: 10096 + 50,
    });
    expect(cappedPage5.value.products[4]).toMatchObject({
      id: 'item-101',
      price: 10100,
    });

    // Exhaustive (< 100) route-named host bootstrap omits removed embedded products in both route & catalog queries
    ctx.lastHostBootstrap = {
      route: {
        epoch: 3,
        routeId: 'collection',
        canonicalPath: '/collections/all',
        params: { type: 'all' },
        publicDataRevision: '3:1',
      },
      catalog: {
        revision: '3:1',
        products: [
          {
            id: 'p1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            price: 850000,
            available: true,
            variants: [],
          },
        ],
      },
    };
    const queryPreview = ctx.queryPreview as (
      init: unknown,
      op: string,
      param: string,
      assets: Record<string, string>,
      cache: Map<string, unknown>,
      activePathname?: string
    ) => { status: string };
    expect(
      queryPreview(
        initialProps,
        'product',
        'orbit-buds',
        {},
        new Map(),
        '/collections/all'
      ).status
    ).toBe('error');
    expect(
      queryPreview(initialProps, 'product', 'orbit-buds', {}, new Map()).status
    ).toBe('error');

    // Matches search terms present only beyond the 240-char shortSpecs truncation in description
    ctx.lastHostBootstrap = undefined;
    const byDeepDescription = resolveRoute(
      initialProps,
      '/search/periscope-telephoto-sensor',
      null,
      {},
      new Map()
    );
    expect(byDeepDescription.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    // Returns NOT_FOUND for nonexistent offline collections & supports all/empty/declared product paths
    const uncatProps = {
      workerOrigin: null,
      previewCatalog: {
        revision: '1',
        categories: [{ id: 'c-empty', slug: 'empty-cat' }],
        products: [
          {
            id: 'u1',
            slug: 'u1',
            name: 'U1',
            price: 100,
            available: true,
            variants: [],
          },
        ],
      },
    };
    expect(
      queryPreview(initialProps, 'collection', 'missing', {}, new Map())
    ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
    expect(
      queryPreview(uncatProps, 'collection', 'missing', {}, new Map())
    ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
    expect(
      queryPreview(uncatProps, 'collection', 'all', {}, new Map())
    ).toMatchObject({
      status: 'ok',
      value: { products: [expect.objectContaining({ id: 'u1' })] },
    });
    expect(
      queryPreview(uncatProps, 'collection', 'empty-cat', {}, new Map())
    ).toMatchObject({ status: 'ok', value: { products: [] } });
    expect(
      queryPreview(uncatProps, 'product', 'products/u1', {}, new Map())
    ).toMatchObject({
      status: 'ok',
      value: expect.objectContaining({ id: 'u1' }),
    });
  });
});
