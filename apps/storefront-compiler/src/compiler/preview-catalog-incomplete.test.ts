import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('incomplete previewCatalog signaling and fallback behavior', () => {
  it('returns SNAPSHOT_STALE instead of false NOT_FOUND on truncated snapshots and resolves omitted framed products via verifyHostProduct', async () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/[handle]', view: 'collection' },
        { path: '/products/[handle]', view: 'product' },
      ],
      URL,
      URLSearchParams,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentMergeSnippet()}\nglobalThis.resolveRoute = resolvePreviewRoutePayload; globalThis.queryPreview = queryEmbeddedPreviewCatalog; globalThis.deriveProps = deriveNextRenderProps; globalThis.mergeRoute = mergeEnrichedRouteWithLiveBootstrap;`,
      ctx
    );

    const queryPreview = ctx.queryPreview as (
      init: unknown,
      op: string,
      param: string,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => Record<string, unknown>;
    const resolveRoute = ctx.resolveRoute as (
      init: unknown,
      target: string,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => { status: string; value: Record<string, unknown> };
    const deriveProps = ctx.deriveProps as (
      prev: Record<string, unknown>,
      route: Record<string, unknown>,
      cat: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => Record<string, unknown>;
    const mergeRoute = ctx.mergeRoute as (
      enriched: Record<string, unknown>,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>,
      opts: Record<string, unknown>
    ) => Promise<Record<string, unknown>>;

    const truncatedProps = {
      workerOrigin: null,
      publicDataRevision: '5:1',
      previewCatalog: {
        revision: '5:1',
        incomplete: true,
        categories: [{ id: 'cat-phones', slug: 'phones', name: 'Phones' }],
        products: [
          {
            id: 'p1',
            slug: 'kept-phone',
            name: 'Kept Phone',
            categorySlug: 'phones',
            price: 500000,
            available: true,
            variants: [],
          },
        ],
        facets: { brands: [], conditions: [], totalMatches: 840 },
      },
    };

    expect(
      queryPreview(truncatedProps, 'product', 'omitted-phone', {}, new Map())
    ).toMatchObject({ status: 'error', code: 'SNAPSHOT_STALE' });
    expect(
      queryPreview(truncatedProps, 'variants', 'omitted-phone', {}, new Map())
    ).toMatchObject({ status: 'error', code: 'SNAPSHOT_STALE' });
    expect(
      queryPreview(truncatedProps, 'collection', 'unlisted-cat', {}, new Map())
    ).toMatchObject({ status: 'error', code: 'SNAPSHOT_STALE' });
    expect(
      queryPreview(truncatedProps, 'collection', 'all', {}, new Map())
    ).toMatchObject({
      status: 'ok',
      value: { incomplete: true, totalMatches: 840 },
    });

    const navOmittedProd = deriveProps(
      {
        view: 'home',
        pathname: '/',
        products: [],
        facets: { brands: [], conditions: [], totalMatches: 840 },
      },
      {
        epoch: 2,
        routeId: 'product',
        canonicalPath: '/products/omitted-phone',
        params: { handle: 'omitted-phone' },
      },
      truncatedProps.previewCatalog,
      {},
      new Map()
    );
    expect(navOmittedProd.view).toBe('product');
    expect(navOmittedProd.snapshotIncomplete).toBe(true);

    // Route-only update without a new catalog preserves snapshotIncomplete and avoids false not_found
    const routeOnlyNext = deriveProps(
      navOmittedProd,
      {
        epoch: 3,
        routeId: 'product',
        canonicalPath: '/products/another-omitted',
        params: { handle: 'another-omitted' },
      },
      null,
      {},
      new Map()
    );
    expect(routeOnlyNext.view).toBe('product');
    expect(routeOnlyNext.snapshotIncomplete).toBe(true);

    const routeAll = resolveRoute(
      truncatedProps,
      '/collections/all',
      null,
      {},
      new Map()
    );
    expect(routeAll.value.facets).toMatchObject({ totalMatches: 840 });
    expect(routeAll.value.snapshotIncomplete).toBe(true);

    const routeOmittedPdp = resolveRoute(
      truncatedProps,
      '/products/omitted-phone',
      null,
      {},
      new Map()
    );
    expect(routeOmittedPdp.value.view).toBe('product');
    expect(routeOmittedPdp.value.snapshotIncomplete).toBe(true);

    // Framed preview verifies omitted PDP via host catalog bridge
    const verifyOk = vi.fn(async () => ({
      status: 'ok',
      value: {
        id: 'p-840',
        slug: 'omitted-phone',
        name: 'Omitted Flagship 840',
        imageUrl: 'https://cdn.example.com/p-840.jpg',
        price: 920000,
        available: true,
        variants: [],
      },
    }));
    const sharedAssets: Record<string, string> = {};
    const staleMerged = await mergeRoute(
      routeOmittedPdp.value,
      null,
      sharedAssets,
      new Map(),
      {
        targetPathname: '/products/omitted-phone',
        allowCacheWrite: false,
        verifyHostProduct: verifyOk,
      }
    );
    expect(staleMerged.productDetail).toMatchObject({ id: 'p-840' });
    expect(sharedAssets).toEqual({});

    const mergedFound = await mergeRoute(
      routeOmittedPdp.value,
      null,
      sharedAssets,
      new Map(),
      { targetPathname: '/products/omitted-phone', verifyHostProduct: verifyOk }
    );
    expect(mergedFound.view).toBe('product');
    expect(mergedFound.productDetail).toMatchObject({
      id: 'p-840',
      name: 'Omitted Flagship 840',
    });
    expect(Object.keys(sharedAssets).length).toBeGreaterThan(0);

    const verifyMissing = vi.fn(async () => ({
      status: 'error',
      code: 'NOT_FOUND',
    }));
    const mergedMissing = await mergeRoute(
      routeOmittedPdp.value,
      null,
      {},
      new Map(),
      {
        targetPathname: '/products/truly-deleted',
        verifyHostProduct: verifyMissing,
      }
    );
    expect(mergedMissing.view).toBe('not_found');
  });
});
