import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('preview-catalog multi-category memberships and cache sync', () => {
  it('retains secondary collections, empty active categories, /collections/all title, and primary slug cache sync', async () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/[type]', view: 'collection' },
        { path: '/[category]/[slug]', view: 'product' },
      ],
      URL,
      URLSearchParams,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentMergeSnippet()}\nglobalThis.resolveRoute = resolvePreviewRoutePayload; globalThis.queryPreview = queryEmbeddedPreviewCatalog; globalThis.normProd = normalizeHostBootstrapProduct; globalThis.remember = rememberEnrichedProducts; globalThis.mergeLive = mergeEnrichedRouteWithLiveBootstrap;`,
      ctx
    );

    const resolveRoute = ctx.resolveRoute as (
      init: unknown,
      target: string,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => {
      value: {
        view: string;
        title: string;
        products: Array<{ slug: string }>;
        productDetail: { slug: string } | null;
      };
    };
    const queryPreview = ctx.queryPreview as (
      init: unknown,
      op: string,
      param: string,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => {
      status: string;
      value: { products: Array<{ slug: string }> };
    };

    const multiCatProps = {
      workerOrigin: null,
      publicDataRevision: '4:1',
      previewCatalog: {
        revision: '4:1',
        categories: [
          { id: 'cat-phones', slug: 'phones', name: 'Phones' },
          { id: 'cat-sale', slug: 'sale', name: 'Sale' },
          { id: 'cat-empty', slug: 'coming-soon', name: 'Coming Soon' },
        ],
        products: [
          {
            id: 'p1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            brand: 'Orbit',
            categorySlug: 'phones',
            categoryId: 'cat-phones',
            categorySlugs: ['phones', 'sale'],
            categoryIds: ['cat-phones', 'cat-sale'],
            price: 850000,
            available: true,
            variants: [],
          },
        ],
      },
    };

    const saleCollection = resolveRoute(
      multiCatProps,
      '/collections/sale',
      null,
      {},
      new Map()
    );
    expect(saleCollection.value).toMatchObject({
      view: 'collection',
      title: 'Sale',
    });
    expect(saleCollection.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const secondaryPdp = resolveRoute(
      multiCatProps,
      '/sale/orbit-phone',
      null,
      {},
      new Map()
    );
    expect(secondaryPdp.value.view).toBe('product');
    expect(secondaryPdp.value.productDetail?.slug).toBe('orbit-phone');

    const emptyActiveCollection = resolveRoute(
      multiCatProps,
      '/collections/coming-soon',
      null,
      {},
      new Map()
    );
    expect(emptyActiveCollection.value.view).toBe('collection');
    expect(emptyActiveCollection.value.products).toEqual([]);

    const allCollection = resolveRoute(
      multiCatProps,
      '/collections/all',
      null,
      {},
      new Map()
    );
    expect(allCollection.value).toMatchObject({
      view: 'collection',
      title: 'all',
    });

    const saleQuery = queryPreview(
      multiCatProps,
      'collection',
      'sale',
      {},
      new Map()
    );
    expect(saleQuery.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const normProd = ctx.normProd as (
      p: unknown,
      a: Record<string, string>,
      c: string,
      m: Map<string, unknown>
    ) => { categorySlug: string; categorySlugs?: string[] };
    const catCache = new Map<string, unknown>([
      [
        'id:p1',
        {
          _enriched: true,
          categorySlug: 'phones',
          categoryId: 'cat-phones',
          categorySlugs: ['phones', 'sale'],
          categoryIds: ['cat-phones', 'cat-sale'],
          variants: [],
        },
      ],
    ]);
    expect(
      normProd(
        {
          id: 'p1',
          slug: 'orbit-phone',
          name: 'Orbit Phone',
          categorySlug: 'tablets',
          categoryId: '',
        },
        {},
        '',
        catCache
      )
    ).toMatchObject({
      categorySlug: 'tablets',
      categorySlugs: ['tablets', 'sale'],
      categoryIds: ['cat-sale'],
    });
    expect(
      normProd(
        { id: 'p1', slug: 'orbit-phone', name: 'Orbit Phone' },
        {},
        '',
        catCache
      )
    ).toMatchObject({
      categorySlug: 'tablets',
      categorySlugs: ['tablets', 'sale'],
      categoryIds: ['cat-sale'],
    });

    // Live overlay replacing primary categorySlug evicts replaced primary slug from embedded fallback array
    const liveReassigned = resolveRoute(
      multiCatProps,
      '/collections/phones',
      {
        catalog: {
          revision: '4:2',
          products: [
            {
              id: 'p1',
              slug: 'orbit-phone',
              name: 'Orbit Phone',
              categorySlug: 'tablets',
              price: 850000,
              available: true,
              variants: [],
            },
          ],
        },
      },
      {},
      new Map()
    );
    expect(liveReassigned.value.products).toEqual([]);

    // rememberEnrichedProducts evicts replaced primary categoryId & read-only merge preserves shared cache
    const remember = ctx.remember as (
      m: Map<string, unknown>,
      s: unknown
    ) => void;
    const mergeLive = ctx.mergeLive as (
      e: unknown,
      b: unknown,
      a: Record<string, string>,
      m: Map<string, unknown>,
      o: { allowCacheWrite: boolean }
    ) => Promise<unknown>;
    const idCache = new Map<string, unknown>();
    remember(idCache, {
      products: [
        {
          id: 'p2',
          slug: 'p2',
          categorySlug: 'phones',
          categoryId: 'cid-phones',
          categoryIds: ['cid-phones', 'cid-sale'],
          variants: [],
        },
      ],
    });
    remember(idCache, {
      products: [
        {
          id: 'p2',
          slug: 'p2',
          categorySlug: 'tablets',
          categoryId: 'cid-tablets',
          variants: [],
        },
      ],
    });
    expect(
      normProd({ id: 'p2', slug: 'p2', name: 'P2' }, {}, '', idCache)
    ).toMatchObject({
      categoryId: 'cid-tablets',
      categoryIds: ['cid-tablets', 'cid-sale'],
    });
    await mergeLive(
      {
        view: 'collection',
        title: 'All',
        products: [
          { id: 'p2', slug: 'p2', categorySlug: 'tablets', variants: [] },
        ],
      },
      {
        catalog: {
          revision: '5',
          products: [
            {
              id: 'p2',
              slug: 'p2',
              name: 'P2',
              categorySlug: 'laptops',
              price: 100,
              available: true,
              variants: [],
            },
          ],
        },
      },
      {},
      idCache,
      { allowCacheWrite: false }
    );
    expect(
      normProd({ id: 'p2', slug: 'p2', name: 'P2' }, {}, '', idCache)
    ).toMatchObject({
      categorySlug: 'tablets',
    });
  });
});
