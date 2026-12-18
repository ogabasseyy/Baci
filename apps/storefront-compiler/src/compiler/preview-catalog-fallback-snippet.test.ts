import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('preview-catalog-fallback-snippet', () => {
  it('suppresses workerOrigin fallback when workerOrigin is null and serves collection/product/variants/route queries offline', () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: { logo: '/assets/logo' },
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/[handle]', view: 'collection' },
        { path: '/products/[handle]', view: 'product' },
        { path: '/search', view: 'search' },
      ],
      document: {
        baseURI: 'https://output.baci-runtime.test/resource/abc/index.html',
      },
      window: { location: { origin: 'https://output.baci-runtime.test' } },
      URL,
      URLSearchParams,
      decodeURIComponent,
      encodeURIComponent,
      Number,
      Array,
      Object,
      Map,
      Set,
      String,
      Boolean,
      Math,
      Promise,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentMergeSnippet()}\nglobalThis.resolveOrigin = resolveWorkerCatalogOrigin; globalThis.queryPreview = queryEmbeddedPreviewCatalog; globalThis.resolveRoute = resolvePreviewRoutePayload;`,
      ctx
    );

    const initialProps = {
      workerOrigin: null,
      publicDataRevision: '7:2',
      previewCatalog: {
        revision: '7:2',
        products: [
          {
            id: 'prod-1',
            slug: 'orbit-pro',
            name: 'Orbit Pro',
            brand: 'Orbit',
            condition: 'New',
            categorySlug: 'phones',
            sku: 'ORB-PRO',
            price: 900000,
            priceNgn: 900000,
            available: true,
            inStock: true,
            variants: [
              {
                id: 'v-1',
                sku: 'ORB-PRO-256',
                label: '256GB',
                price: 900000,
                available: true,
              },
            ],
          },
          {
            id: 'prod-2',
            slug: 'orbit-buds',
            name: 'Orbit Buds',
            brand: 'AudioLab',
            condition: 'Refurbished',
            categorySlug: 'audio',
            sku: 'ORB-BUDS',
            price: 120000,
            priceNgn: 120000,
            available: false,
            inStock: false,
            variants: [],
          },
        ],
        facets: {
          brands: [
            { value: 'Orbit', count: 1 },
            { value: 'AudioLab', count: 1 },
          ],
          conditions: [
            { value: 'New', count: 1 },
            { value: 'Refurbished', count: 1 },
          ],
          totalMatches: 2,
        },
      },
    };

    const resolveOrigin = ctx.resolveOrigin as (p: unknown) => string;
    expect(resolveOrigin(initialProps)).toBe('');

    const queryPreview = ctx.queryPreview as (
      init: unknown,
      op: string,
      param: string,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => { status: string; value?: unknown };

    const col = queryPreview(
      initialProps,
      'collection',
      'phones',
      {},
      new Map()
    );
    expect(col.status).toBe('ok');
    expect(
      (col.value as { products: Array<{ slug: string }> }).products.map(
        (p) => p.slug
      )
    ).toEqual(['orbit-pro']);

    const prod = queryPreview(
      initialProps,
      'product',
      'orbit-pro',
      {},
      new Map()
    );
    expect(prod.status).toBe('ok');
    expect((prod.value as { id: string; sku: string; price: number }).id).toBe(
      'prod-1'
    );
    expect((prod.value as { sku: string }).sku).toBe('ORB-PRO');
    expect((prod.value as { price: number }).price).toBe(900000);

    const vars = queryPreview(
      initialProps,
      'variants',
      'prod-1',
      {},
      new Map()
    );
    expect(vars.status).toBe('ok');
    expect(vars.value as unknown[]).toHaveLength(1);

    const resolveRoute = ctx.resolveRoute as (
      init: unknown,
      target: string,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => { status: string; value: Record<string, unknown> };

    const audioRoute = resolveRoute(
      initialProps,
      '/collections/audio',
      null,
      {},
      new Map()
    );
    expect(audioRoute.value.view).toBe('collection');
    expect(
      (audioRoute.value.products as Array<{ slug: string }>)[0]?.slug
    ).toBe('orbit-buds');

    const pdpRoute = resolveRoute(
      initialProps,
      '/products/orbit-pro',
      null,
      {},
      new Map()
    );
    expect(pdpRoute.value.view).toBe('product');
    expect((pdpRoute.value.productDetail as { id: string }).id).toBe('prod-1');

    // Uses hostRows as active membership source (merging embedded metadata & keeping disjoint host products)
    const hostFiltered = resolveRoute(
      initialProps,
      '/',
      {
        catalog: {
          revision: '8:1',
          products: [
            {
              id: 'prod-1',
              slug: 'orbit-pro',
              name: 'Orbit Pro',
              price: 880000,
              available: true,
              variants: [],
            },
            {
              id: 'prod-host-only',
              slug: 'orbit-watch',
              name: 'Orbit Watch',
              price: 250000,
              available: true,
              variants: [],
            },
          ],
        },
      },
      {},
      new Map()
    );
    expect(
      hostFiltered.value.products as Array<{ id: string; price: number }>
    ).toEqual([
      expect.objectContaining({ id: 'prod-1', price: 880000, brand: 'Orbit' }),
      expect.objectContaining({ id: 'prod-host-only', price: 250000 }),
    ]);

    // Host SKU is preserved when embedded preview product omits SKU, while missing host SKU clears cached SKU
    const skuLessEmbedded = {
      workerOrigin: null,
      publicDataRevision: '9:1',
      previewCatalog: {
        revision: '9:1',
        products: [
          {
            id: 'prod-no-sku',
            slug: 'orbit-lite',
            name: 'Orbit Lite',
            brand: 'Orbit',
            categorySlug: 'phones',
            canonicalPath: '/phones/orbit-lite',
            price: 300000,
            priceNgn: 300000,
            available: true,
            inStock: true,
            variants: [],
          },
        ],
      },
    };
    const withHostSku = resolveRoute(
      skuLessEmbedded,
      '/phones/orbit-lite',
      {
        catalog: {
          revision: '9:2',
          products: [
            {
              id: 'prod-no-sku',
              slug: 'orbit-lite',
              name: 'Orbit Lite',
              sku: 'HOST-LITE-SKU',
              canonicalPath: '/phones/orbit-lite',
              price: 295000,
              available: true,
              variants: [],
            },
          ],
        },
      },
      {},
      new Map()
    );
    expect(withHostSku.value.view).toBe('product');
    expect(
      (withHostSku.value.productDetail as { sku?: string; price: number })?.sku
    ).toBe('HOST-LITE-SKU');

    const cachedEntry = { _enriched: true, sku: 'STALE-SKU', variants: [] };
    const staleSkuCache = new Map<string, unknown>([
      ['id:prod-no-sku', cachedEntry],
      ['sku:STALE-SKU', cachedEntry],
    ]);
    const clearedSku = resolveRoute(
      skuLessEmbedded,
      '/phones/orbit-lite',
      {
        catalog: {
          revision: '9:3',
          products: [
            {
              id: 'prod-no-sku',
              slug: 'orbit-lite',
              name: 'Orbit Lite',
              canonicalPath: '/phones/orbit-lite',
              price: 295000,
              available: true,
              variants: [],
            },
          ],
        },
      },
      {},
      staleSkuCache
    );
    expect(
      (clearedSku.value.productDetail as { sku?: string })?.sku
    ).toBeUndefined();
    expect(staleSkuCache.has('sku:STALE-SKU')).toBe(false);
  });
});
