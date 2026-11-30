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

describe('route-enrichment-snippet revision tracking', () => {
  it('requires correlatable snapshot convergence across multi-step host advances (H1 -> H3 vs W1 -> W2 -> W3)', async () => {
    let workerRev = '5:1';
    let workerCatalogRev = '1'.repeat(64);
    let workerBrand = 'OldBrand';
    let fetchCount = 0;
    const scheduledTimers: (() => void)[] = [];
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
      DECLARED_ROUTES: [{ path: '/collections/:handle', view: 'collection' }],
      hostEpoch: 1,
      lastHostBootstrap: null,
      setTimeout: (cb: () => void) => {
        scheduledTimers.push(cb);
        return scheduledTimers.length;
      },
      clearTimeout: () => {},
      fetch: async () => {
        fetchCount += 1;
        return {
          json: async () => ({
            status: 'ok',
            value: {
              view: 'collection',
              title: 'Phones',
              publicDataRevision: workerRev,
              ...(workerCatalogRev
                ? { catalogRevision: workerCatalogRev }
                : {}),
              products: [
                {
                  id: 'p1',
                  slug: 'iphone-16',
                  name: 'iPhone 16',
                  brand: workerBrand,
                  shortSpecs: `${workerBrand} specs`,
                  priceNgn: 1000,
                  inStock: true,
                  variants: [],
                },
              ],
              facets: {
                brands: [{ value: workerBrand, count: 1 }],
                conditions: [],
                totalMatches: 1,
              },
              productDetail: null,
            },
          }),
        };
      },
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

    const appliedBrands: string[] = [];
    let state: { props: Record<string, unknown>; epoch: number } = {
      props: {
        pathname: '/collections/phones',
        view: 'collection',
        title: 'Phones',
      },
      epoch: 1,
    };
    const enricher = ctx.createEnricher?.(
      {
        workerOrigin: 'https://worker.test',
        pathname: '/collections/phones',
        publicDataRevision: '5:1',
      },
      {},
      new Map(),
      () => state,
      (next) => {
        state = { props: next, epoch: state.epoch };
        const first = (next.products as Record<string, unknown>[])?.[0];
        appliedBrands.push(String(first?.brand ?? ''));
      }
    );

    const flushMicrotasks = () => new Promise<void>((r) => setImmediate(r));
    const shaA = '1'.repeat(64);
    expect(
      enricher?.('/collections/phones', 1, {
        catalog: {
          revision: shaA,
          products: [
            { id: 'p1', slug: 'iphone-16', price: 1000, available: true },
          ],
        },
      })
    ).toBe(true);
    await flushMicrotasks();
    expect(fetchCount).toBe(1);
    expect(appliedBrands).toEqual(['OldBrand']);
    expect(scheduledTimers).toHaveLength(0);

    const shaB = '2'.repeat(64);
    const shaC = '3'.repeat(64);
    state = { ...state, epoch: 2 };
    expect(
      enricher?.('/collections/phones', 2, {
        catalog: {
          revision: shaC,
          products: [
            { id: 'p1', slug: 'iphone-16', price: 1200, available: true },
          ],
        },
      })
    ).toBe(true);
    await flushMicrotasks();
    expect(fetchCount).toBe(2);
    expect(appliedBrands).toEqual(['OldBrand']);
    expect(scheduledTimers).toHaveLength(1);

    // Worker advances only one step (W1 -> W2 / H2 while host is at H3): must remain stale and keep retrying
    workerRev = '6:1';
    workerCatalogRev = shaB;
    workerBrand = 'MidBrand';
    scheduledTimers.shift()?.();
    await flushMicrotasks();
    expect(fetchCount).toBe(3);
    expect(appliedBrands).toEqual(['OldBrand']);
    expect(scheduledTimers).toHaveLength(1);

    // Worker reaches W3 / H3: now converged
    workerRev = '7:1';
    workerCatalogRev = shaC;
    workerBrand = 'NewBrand';
    scheduledTimers.shift()?.();
    await flushMicrotasks();
    expect(fetchCount).toBe(4);
    expect(appliedBrands).toEqual(['OldBrand', 'NewBrand']);
    expect(scheduledTimers).toHaveLength(0);

    expect(
      enricher?.('/collections/phones', 2, {
        catalog: {
          revision: shaC,
          products: [
            { id: 'p1', slug: 'iphone-16', price: 1200, available: true },
          ],
        },
      })
    ).toBe(false);
  });

  it('schedules bounded retries when the initial enrichment fetch for a newly navigated route fails transiently', async () => {
    let attempts = 0;
    const timers: (() => void)[] = [];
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
      DECLARED_ROUTES: [{ path: '/collections/:handle', view: 'collection' }],
      hostEpoch: 2,
      lastHostBootstrap: null,
      setTimeout: (cb: () => void) => {
        timers.push(cb);
        return timers.length;
      },
      clearTimeout: () => {},
      fetch: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('network_timeout');
        return {
          json: async () => ({
            status: 'ok',
            value: {
              view: 'collection',
              title: 'Laptops',
              publicDataRevision: '5:1',
              products: [
                {
                  id: 'p2',
                  slug: 'macbook-pro',
                  name: 'MacBook Pro',
                  brand: 'Apple',
                  condition: 'New',
                  shortSpecs: 'M4 Pro',
                  priceNgn: 2500000,
                  inStock: true,
                  variants: [],
                },
              ],
              facets: {
                brands: [{ value: 'Apple', count: 1 }],
                conditions: [{ value: 'New', count: 1 }],
                totalMatches: 1,
              },
              productDetail: null,
            },
          }),
        };
      },
      URL,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentSnippet()}\nglobalThis.createEnricher = createRouteEnricher;`,
      ctx
    );

    const flush = () => new Promise<void>((r) => setImmediate(r));
    let state: { props: Record<string, unknown>; epoch: number } = {
      props: {
        pathname: '/collections/laptops',
        view: 'collection',
        title: 'Col',
      },
      epoch: 2,
    };
    const enricher = ctx.createEnricher?.(
      {
        workerOrigin: 'https://worker.test',
        pathname: '/',
        publicDataRevision: '5:1',
      },
      {},
      new Map(),
      () => state,
      (next) => {
        state = { props: next, epoch: state.epoch };
      }
    );

    expect(
      enricher?.('/collections/laptops', 2, {
        catalog: {
          revision: '3'.repeat(64),
          products: [
            { id: 'p2', slug: 'macbook-pro', price: 2500000, available: true },
          ],
        },
      })
    ).toBe(true);
    await flush();
    expect(attempts).toBe(1);
    expect(timers).toHaveLength(1);

    timers.shift()?.();
    await flush();
    expect(attempts).toBe(2);
    const enriched = (state.props.products as Record<string, unknown>[])?.[0];
    expect(enriched).toMatchObject({
      slug: 'macbook-pro',
      brand: 'Apple',
      condition: 'New',
      shortSpecs: 'M4 Pro',
    });
  });
});
