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
  it('tracks host and worker revisions separately and retries when worker snapshot lags behind a host revision advance', async () => {
    let workerRev = '5:1';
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
    state = { ...state, epoch: 2 };
    expect(
      enricher?.('/collections/phones', 2, {
        catalog: {
          revision: shaB,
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

    workerRev = '6:1';
    workerBrand = 'NewBrand';
    scheduledTimers.shift()?.();
    await flushMicrotasks();
    expect(fetchCount).toBe(3);
    expect(appliedBrands).toEqual(['OldBrand', 'NewBrand']);

    expect(
      enricher?.('/collections/phones', 2, {
        catalog: {
          revision: shaB,
          products: [
            { id: 'p1', slug: 'iphone-16', price: 1200, available: true },
          ],
        },
      })
    ).toBe(false);
  });
});
