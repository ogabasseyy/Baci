import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('host-bootstrap-state-snippet', () => {
  it('merges cached card enrichment fields across narrow host bootstrap updates and resolves PDP routes', () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/products/[handle]', view: 'product' },
      ],
      URL,
      decodeURIComponent,
      Array,
      Object,
      Map,
      Set,
      String,
      Boolean,
      Math,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\nglobalThis.remember = rememberEnrichedProducts; globalThis.derive = deriveNextRenderProps;`,
      ctx
    );
    const cache = new Map();
    const initial = {
      view: 'home',
      pathname: '/',
      title: 'Home',
      products: [
        {
          id: 'p1',
          slug: 'iphone-16',
          name: 'iPhone 16',
          brand: 'Apple',
          condition: 'New',
          shortSpecs: 'A18 chip',
          priceNgn: 1500000,
          inStock: true,
          variants: [
            {
              id: 'v1',
              sku: 'OGA-16-128',
              label: '128GB',
              storage: '128GB',
              color: 'Obsidian',
              priceNgn: 1500000,
              inStock: true,
            },
          ],
        },
      ],
      facets: {
        brands: [{ value: 'Apple', count: 1 }],
        conditions: [],
        totalMatches: 1,
      },
      productDetail: null,
      publicDataRevision: '1:1',
    };
    (ctx.remember as (c: unknown, s: unknown) => void)(cache, initial);
    const next = (
      ctx.derive as (
        prev: unknown,
        r: unknown,
        cat: unknown,
        assets: unknown,
        c: unknown
      ) => Record<string, unknown>
    )(
      initial,
      {
        epoch: 2,
        routeId: 'product',
        canonicalPath: '/products/iphone-16',
        params: { handle: 'iphone-16' },
        publicDataRevision: '1:2',
      },
      {
        products: [
          {
            id: 'p1',
            slug: 'iphone-16',
            name: 'iPhone 16',
            price: 1450000,
            available: false,
            variants: [
              {
                id: 'v1',
                label: '128GB',
                price: 1450000,
                available: false,
              },
            ],
          },
        ],
      },
      {},
      cache
    );
    expect(next.view).toBe('product');
    const detail = next.productDetail as Record<string, unknown>;
    expect(detail?.brand).toBe('Apple');
    expect(detail?.inStock).toBe(false);
    expect(detail?.variants).toEqual([
      expect.objectContaining({
        id: 'v1',
        sku: 'OGA-16-128',
        label: '128GB',
        storage: '128GB',
        color: 'Obsidian',
        price: 1450000,
        priceNgn: 1450000,
        available: false,
        inStock: false,
      }),
    ]);
  });

  it('requires every captured product identifier and qualifier to agree before selecting productDetail', () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/:productId/:productSlug', view: 'product' },
        { path: '/c/:category/:productSlug', view: 'product' },
      ],
      URL,
      decodeURIComponent,
      Array,
      Object,
      Map,
      Set,
      String,
      Boolean,
      Math,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\nglobalThis.derive = deriveNextRenderProps;`,
      ctx
    );
    if (typeof ctx.derive !== 'function') {
      throw new Error('Expected deriveNextRenderProps export');
    }
    const derive = (
      prevArg: unknown,
      routeArg: unknown
    ): Record<string, unknown> => {
      const res = (ctx.derive as (...args: unknown[]) => unknown)(
        prevArg,
        routeArg,
        null,
        {},
        new Map()
      );
      if (!res || typeof res !== 'object') {
        throw new Error('Expected derived props object');
      }
      return res as Record<string, unknown>;
    };
    const prev = {
      view: 'home',
      pathname: '/',
      title: 'Home',
      products: [
        {
          id: 'prod-A',
          slug: 'iphone-16',
          name: 'iPhone 16',
          categorySlug: 'smartphones',
          canonicalPath: '/c/smartphones/iphone-16',
          variants: [{ id: 'v1', sku: 'SKU-A' }],
        },
        {
          id: 'prod-B',
          slug: 'galaxy-s25',
          name: 'Galaxy S25',
          categorySlug: 'smartphones',
          canonicalPath: '/c/smartphones/galaxy-s25',
          variants: [{ id: 'v2', sku: 'SKU-B' }],
        },
      ],
      facets: { brands: [], conditions: [], totalMatches: 2 },
      productDetail: null,
      publicDataRevision: '1:1',
    };

    const disagreeingIds = derive(prev, {
      epoch: 2,
      routeId: 'product',
      canonicalPath: '/prod-A/galaxy-s25',
      params: {},
      publicDataRevision: '1:2',
    });
    expect(disagreeingIds.view).toBe('not_found');
    expect(disagreeingIds.productDetail).toBeNull();

    const wrongCategory = derive(prev, {
      epoch: 3,
      routeId: 'product',
      canonicalPath: '/c/laptops/iphone-16',
      params: {},
      publicDataRevision: '1:3',
    });
    expect(wrongCategory.view).toBe('not_found');
    expect(wrongCategory.productDetail).toBeNull();

    const matchingBoth = derive(prev, {
      epoch: 4,
      routeId: 'product',
      canonicalPath: '/prod-A/iphone-16',
      params: {},
      publicDataRevision: '1:4',
    });
    expect(matchingBoth.view).toBe('product');
    const detail = matchingBoth.productDetail;
    expect(
      detail && typeof detail === 'object' && 'id' in detail ? detail.id : null
    ).toBe('prod-A');
  });
});
