import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentSnippet } from './route-enrichment-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

type RouteEnricherFn = (
  p: string,
  ep: number,
  boot: unknown,
  explicitCanonicalPath?: string
) => boolean;

describe('route-enrichment-merge-snippet', () => {
  it('preserves valid worker search/collection rows beyond the 100-row host bootstrap cap while excluding host NOT_FOUND deletions', async () => {
    const catalogChecks: string[] = [];
    const cappedHostProducts = Array.from({ length: 100 }, (_, i) => ({
      id: `p-${i + 1}`,
      slug: `slug-${i + 1}`,
      name: `Item ${i + 1}`,
      price: 1000 + i,
      available: true,
    }));
    const ctx: {
      createEnricher?: (
        init: unknown,
        assets: unknown,
        cache: unknown,
        getS: () => unknown,
        apply: (next: Record<string, unknown>) => void
      ) => RouteEnricherFn;
      [key: string]: unknown;
    } = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [{ path: '/search', view: 'search' }],
      hostEpoch: 2,
      hostPort: {},
      lastHostBootstrap: null,
      window: { parent: {} },
      dispatchFramedCatalog: async (_m: string, _k: string, slug: string) => {
        catalogChecks.push(slug);
        if (slug === 'slug-150') {
          return {
            status: 'ok',
            value: {
              id: 'p-150',
              slug: 'slug-150',
              name: 'Pixel 9 Pro',
              price: 950000,
              available: false,
              variants: [],
            },
          };
        }
        if (slug === 'slug-deleted-151') {
          return {
            status: 'error',
            code: 'NOT_FOUND',
            message: 'Product unavailable.',
          };
        }
        return {
          status: 'error',
          code: 'INSUFFICIENT_SCOPE',
          message: 'Capability unavailable.',
        };
      },
      fetch: async () => ({
        json: async () => ({
          status: 'ok',
          value: {
            view: 'search',
            title: 'Search Results',
            publicDataRevision: '5:2',
            products: [
              {
                id: 'p-5',
                slug: 'slug-5',
                name: 'Item 5',
                brand: 'Apple',
                priceNgn: 900,
                inStock: true,
                variants: [],
              },
              {
                id: 'p-150',
                slug: 'slug-150',
                name: 'Pixel 9 Pro',
                brand: 'Google',
                priceNgn: 800000,
                inStock: true,
                variants: [],
              },
              {
                id: 'p-151',
                slug: 'slug-deleted-151',
                name: 'Unpublished Item',
                brand: 'Nokia',
                priceNgn: 50000,
                inStock: true,
                variants: [],
              },
              {
                id: 'p-152',
                slug: 'slug-152',
                name: 'Beyond Cap Unverified',
                brand: 'Sony',
                priceNgn: 400000,
                inStock: true,
                variants: [],
              },
            ],
            facets: {
              brands: [{ value: 'Google', count: 1 }],
              conditions: [],
              totalMatches: 4,
            },
            productDetail: null,
          },
        }),
      }),
      URL,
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
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentSnippet()}\nglobalThis.createEnricher = createRouteEnricher;`,
      ctx
    );

    let resolveApplied: ((v: Record<string, unknown>) => void) | undefined;
    const appliedPromise = new Promise<Record<string, unknown>>((r) => {
      resolveApplied = r;
    });
    const state = {
      props: { pathname: '/search', view: 'search', title: 'Search' },
      epoch: 2,
    };
    const enricher = ctx.createEnricher?.(
      {
        workerOrigin: 'https://worker.test',
        pathname: '/',
        publicDataRevision: '5:2',
      },
      {},
      new Map(),
      () => state,
      (next) => resolveApplied?.(next)
    );
    expect(
      enricher?.(
        '/search',
        2,
        {
          route: {
            epoch: 2,
            routeId: 'search',
            canonicalPath: '/search?q=pixel',
            params: {},
            publicDataRevision: 'a'.repeat(64),
          },
          catalog: { revision: 'a'.repeat(64), products: cappedHostProducts },
        },
        '/search?q=pixel'
      )
    ).toBe(true);
    const applied = await appliedPromise;

    expect(catalogChecks).toEqual(['slug-150', 'slug-deleted-151', 'slug-152']);
    const rows = (applied.products as Record<string, unknown>[]) ?? [];
    expect(rows.map((r) => r.slug)).toEqual(['slug-5', 'slug-150', 'slug-152']);
    expect(rows[0]).toMatchObject({
      slug: 'slug-5',
      brand: 'Apple',
      price: 1004,
      available: true,
    });
    expect(rows[1]).toMatchObject({
      slug: 'slug-150',
      brand: 'Google',
      price: 950000,
      available: false,
    });
    expect(rows[2]).toMatchObject({
      slug: 'slug-152',
      brand: 'Sony',
      price: 400000,
    });
  });

  it('keeps retrying intermediate comparable worker revisions (5:1 -> 6:1 -> 7:1) and preserves host assets while stale', async () => {
    let workerRev = '6:1';
    const timers: (() => void)[] = [];
    const runtimeAssets: Record<string, string> = {
      'catalog-product-p1': 'https://cdn.baci.test/live-v7.jpg',
    };
    const ctx: { createEnricher?: (...a: unknown[]) => RouteEnricherFn } = {};
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentSnippet()}\nglobalThis.createEnricher = createRouteEnricher;`,
      Object.assign(ctx, {
        ASSETS_MAP: {},
        DECLARED_ROUTES: [{ path: '/collections/:h', view: 'collection' }],
        hostEpoch: 2,
        lastHostBootstrap: null,
        setTimeout: (cb: () => void) => timers.push(cb),
        clearTimeout: () => {},
        fetch: async () => ({
          json: async () => ({
            status: 'ok',
            value: {
              view: 'collection',
              title: 'Phones',
              publicDataRevision: workerRev,
              products: [
                {
                  id: 'p1',
                  slug: 's1',
                  name: 'Phone',
                  brand: workerRev === '7:1' ? 'Fresh7' : 'Stale6',
                  imageUrl: `https://cdn.baci.test/${workerRev}.jpg`,
                  priceNgn: 100,
                  inStock: true,
                  variants: [],
                },
              ],
              facets: { brands: [], conditions: [], totalMatches: 1 },
              productDetail: null,
            },
            assets: {
              'catalog-product-p1': `https://cdn.baci.test/${workerRev}.jpg`,
            },
          }),
        }),
        URL,
      })
    );
    const flush = () => new Promise<void>((r) => setImmediate(r));
    let state = {
      props: { pathname: '/collections/phones', view: 'collection' } as Record<
        string,
        unknown
      >,
      epoch: 2,
    };
    const enricher = ctx.createEnricher?.(
      {
        workerOrigin: 'https://worker.test',
        pathname: '/',
        publicDataRevision: '5:1',
      },
      runtimeAssets,
      new Map(),
      () => state,
      (next: Record<string, unknown>) => {
        state = { props: next, epoch: state.epoch };
      }
    );
    expect(
      enricher?.('/collections/phones', 2, {
        catalog: {
          revision: '7:1',
          products: [
            {
              id: 'p1',
              slug: 's1',
              price: 100,
              available: true,
              image: { assetId: 'catalog-product-p1', alt: 'v7' },
            },
          ],
        },
      })
    ).toBe(true);
    await flush();
    // Stale intermediate '6:1' response must not overwrite host's v7 asset URL and must schedule retry
    expect(runtimeAssets['catalog-product-p1']).toBe(
      'https://cdn.baci.test/live-v7.jpg'
    );
    expect(timers).toHaveLength(1);

    workerRev = '7:1';
    timers.shift()?.();
    await flush();
    const first = (state.props.products as Record<string, unknown>[])?.[0];
    expect(first?.brand).toBe('Fresh7');
  });
});
