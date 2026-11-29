import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentSnippet } from './route-enrichment-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

type RouteEnricherFn = {
  (p: string, ep: number, boot: unknown): boolean;
  createNavHooks: (
    p: string,
    s: string
  ) => {
    onSend: () => unknown;
    onSettle: (slot: unknown, res: unknown) => void;
  };
};

describe('route-enrichment-snippet', () => {
  it('enriches same-path equal-epoch query navigations, does not suppress newer epochs, and drops out-of-order stale query responses', async () => {
    const pendingResolvers = new Map<string, (brand: string) => void>();
    const requestedUrls: string[] = [];
    const appliedTitles: string[] = [];
    const ctx: {
      createEnricher?: (
        init: unknown,
        assets: unknown,
        cache: unknown,
        getS: () => unknown,
        apply: (next: Record<string, unknown>) => void
      ) => RouteEnricherFn;
      hostEpoch: number;
      [key: string]: unknown;
    } = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [{ path: '/collections/[handle]', view: 'collection' }],
      hostEpoch: 2,
      lastHostBootstrap: null,
      fetch: (url: string) => {
        requestedUrls.push(url);
        return new Promise((resolve) => {
          pendingResolvers.set(`${requestedUrls.length}:${url}`, (brand) => {
            resolve({
              json: async () => ({
                status: 'ok',
                value: {
                  view: 'collection',
                  title: `${brand} Phones`,
                  products: [
                    {
                      id: `p-${brand}`,
                      slug: `s-${brand}`,
                      name: brand,
                      brand,
                      priceNgn: 100,
                      inStock: true,
                      variants: [],
                    },
                  ],
                  facets: {
                    brands: [{ value: brand, count: 1 }],
                    conditions: [],
                    totalMatches: 1,
                  },
                  productDetail: null,
                },
              }),
            });
          });
        });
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
    if (typeof ctx.createEnricher !== 'function') {
      throw new Error('Expected createRouteEnricher');
    }

    let state: { props: Record<string, unknown>; epoch: number } = {
      props: {
        pathname: '/collections/phones',
        view: 'collection',
        title: 'Col',
      },
      epoch: 2,
    };
    const applyWaiters: (() => void)[] = [];
    const waitForNextApply = () =>
      new Promise<void>((resolve) => {
        applyWaiters.push(resolve);
      });
    const enricher = ctx.createEnricher(
      { workerOrigin: 'https://worker.test', pathname: '/collections/phones' },
      {},
      new Map(),
      () => state,
      (next) => {
        state = { props: next, epoch: state.epoch };
        appliedTitles.push(String(next.title));
        applyWaiters.shift()?.();
      }
    );

    // 1. Navigating to ?brand=Apple and immediately returning to unfiltered enrichedKey ('/collections/phones')
    // invalidates the pending Apple request even though unfiltered needs no new fetch
    const earlyAppleHooks = enricher.createNavHooks(
      '/collections/phones',
      '?brand=EarlyApple'
    );
    const earlyAppleSlot = earlyAppleHooks.onSend();
    enricher('/collections/phones', 2, null);
    earlyAppleHooks.onSettle(earlyAppleSlot, {
      status: 'ok',
      value: { epoch: 2 },
    });
    expect(requestedUrls).toHaveLength(1);

    const backUnfilteredHooks = enricher.createNavHooks(
      '/collections/phones',
      ''
    );
    const backSlot = backUnfilteredHooks.onSend();
    enricher('/collections/phones', 2, null);
    backUnfilteredHooks.onSettle(backSlot, {
      status: 'ok',
      value: { epoch: 2 },
    });
    expect(requestedUrls).toHaveLength(1);
    const earlyKey = [...pendingResolvers.keys()][0] ?? '';
    pendingResolvers.get(earlyKey)?.('EarlyApple');
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(appliedTitles).toEqual([]);

    // 2. Apple starts at epoch 2 (real order: onSend -> equal-epoch route -> onSettle), then Samsung starts at epoch 2 BEFORE Apple resolves
    const appleHooks = enricher.createNavHooks(
      '/collections/phones',
      '?brand=Apple'
    );
    const appleSlot = appleHooks.onSend();
    enricher('/collections/phones', 2, null);
    appleHooks.onSettle(appleSlot, { status: 'ok', value: { epoch: 2 } });
    expect(requestedUrls).toHaveLength(2);

    const samsungHooks = enricher.createNavHooks(
      '/collections/phones',
      '?brand=Samsung'
    );
    const samsungSlot = samsungHooks.onSend();
    samsungHooks.onSettle(samsungSlot, { status: 'ok', value: { epoch: 2 } });
    expect(requestedUrls).toHaveLength(3);

    // Complete in reverse order: Samsung resolves first, stale Apple resolves second and is ignored
    const keys = [...pendingResolvers.keys()];
    const samsungDone = waitForNextApply();
    pendingResolvers.get(keys[2] ?? '')?.('Samsung');
    await samsungDone;
    expect(appliedTitles).toEqual(['Samsung Phones']);

    pendingResolvers.get(keys[1] ?? '')?.('Apple');
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(appliedTitles).toEqual(['Samsung Phones']);

    // 3. Pending request at epoch 2 does not suppress advancing to epoch 3 on the same pathname + query
    const xiaomiE2 = enricher.createNavHooks(
      '/collections/phones',
      '?brand=Xiaomi'
    );
    const slotE2 = xiaomiE2.onSend();
    xiaomiE2.onSettle(slotE2, { status: 'ok', value: { epoch: 2 } });
    expect(requestedUrls).toHaveLength(4);

    ctx.hostEpoch = 3;
    state = { ...state, epoch: 3 };
    const xiaomiE3 = enricher.createNavHooks(
      '/collections/phones',
      '?brand=Xiaomi'
    );
    const slotE3 = xiaomiE3.onSend();
    xiaomiE3.onSettle(slotE3, { status: 'ok', value: { epoch: 3 } });
    expect(requestedUrls).toHaveLength(5);
    const xiaomiDone = waitForNextApply();
    const e3Key = [...pendingResolvers.keys()][4] ?? '';
    pendingResolvers.get(e3Key)?.('Xiaomi');
    await xiaomiDone;
    expect(appliedTitles).toEqual(['Samsung Phones', 'Xiaomi Phones']);

    // 4. Same-path bootstrap with a newer catalog revision triggers re-enrichment even when cached fields exist
    state = {
      props: {
        pathname: '/collections/phones',
        view: 'collection',
        title: 'Col',
      },
      epoch: 4,
    };
    const samePathBootstrap = enricher('/collections/phones', 4, {
      catalog: {
        revision: 'rev-new-9',
        products: [],
      },
      route: {
        epoch: 4,
        routeId: 'collection',
        canonicalPath: '/collections/phones',
        params: {},
        publicDataRevision: 'rev-new-9',
      },
    });
    expect(samePathBootstrap).toBe(true);
    expect(requestedUrls).toHaveLength(6);
    const revDone = waitForNextApply();
    const revKey = [...pendingResolvers.keys()][5] ?? '';
    pendingResolvers.get(revKey)?.('UnpublishedBrand');
    await revDone;
    // Empty authoritative host catalog products: [] excludes stale worker rows
    expect(state.props.products).toEqual([]);

    const memberDone = waitForNextApply();
    expect(
      enricher('/collections/phones', 5, {
        catalog: {
          revision: 'rev-new-10',
          products: [
            { id: 'p-Apple', slug: 's-Apple', price: 250, available: true },
          ],
        },
      })
    ).toBe(true);
    const memberKey = [...pendingResolvers.keys()][6] ?? '';
    pendingResolvers.get(memberKey)?.('Samsung');
    await memberDone;
    // Stale worker row 'p-Samsung' absent from host products ['p-Apple'] is filtered out
    expect(state.props.products).toEqual([]);
  });
});
