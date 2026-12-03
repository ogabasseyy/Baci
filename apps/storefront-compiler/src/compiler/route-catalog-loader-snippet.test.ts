import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRouteCatalogLoaderSnippet } from './route-catalog-loader-snippet';
import { buildSsrCatalogProjectionSnippet } from './ssr-catalog-projection';

type RouteCatalogLoaderFn = (
  route: { view: string; params: Record<string, string> } | null,
  sp: URLSearchParams
) => Promise<{
  status: number;
  view: string;
  title: string;
  productDetail: Record<string, unknown> | null;
}>;

function createLoaderHarness(
  handler: (ep: string, kind: string) => { ok: boolean; data?: unknown }
) {
  const calls: { ep: string; kind: string }[] = [];
  const ctx: { load?: RouteCatalogLoaderFn; [key: string]: unknown } = {
    ASSETS_MAP: {},
    EMPTY_FACETS: { brands: [], conditions: [], totalMatches: 0 },
    isFiniteNumber: (v: unknown) => typeof v === 'number' && Number.isFinite(v),
    canonicalizeSearchParams: (sp: URLSearchParams) => new URLSearchParams(sp),
    formatUpstreamRevision: () => '1:1',
    fetchCatalogJson: async (ep: string, kind: string) => {
      calls.push({ ep, kind });
      return handler(ep, kind);
    },
    URLSearchParams,
    encodeURIComponent,
    Array,
    Object,
    Boolean,
    String,
  };
  vm.runInNewContext(
    `${buildSsrCatalogProjectionSnippet()}\n${buildRouteCatalogLoaderSnippet()}\nglobalThis.load = loadDeclaredRouteCatalog;`,
    ctx
  );
  if (typeof ctx.load !== 'function') {
    throw new Error('Expected loadDeclaredRouteCatalog entry point');
  }
  return {
    calls,
    load: ctx.load,
  };
}

const SAMPLE_PRODUCT = {
  id: 'prod-16',
  slug: 'iphone-16',
  sku: 'APL-16-BASE',
  name: 'iPhone 16',
  categorySlug: 'smartphones',
  categoryId: 'cat-phones-uuid',
  brand: 'Apple',
  condition: 'New',
  priceNgn: 1500000,
  inStock: true,
  variants: [
    {
      id: 'var-128',
      sku: 'APL-16-128',
      label: '128GB',
      priceNgn: 1500000,
      inStock: true,
    },
  ],
};

describe('route-catalog-loader-snippet', () => {
  it('propagates dynamic search route parameters (:q, :brand, :condition, :category, :categoryId) to upstream search', async () => {
    const { calls, load } = createLoaderHarness(() => ({
      ok: true,
      data: { title: 'Filtered Search', products: [], facets: undefined },
    }));

    const res = await load(
      {
        view: 'search',
        params: {
          category: 'smartphones',
          categoryId: 'cat-phones-uuid',
          brand: 'Apple',
          condition: 'New',
          page: '2',
          q: 'pro max',
        },
      },
      new URLSearchParams()
    );
    expect(res.status).toBe(200);
    const sentParams = new URL(calls[0]?.ep ?? '').searchParams;
    expect(sentParams.get('category')).toBe('smartphones');
    expect(sentParams.get('categoryId')).toBe('cat-phones-uuid');
    expect(sentParams.get('brand')).toBe('Apple');
    expect(sentParams.get('condition')).toBe('New');
    expect(sentParams.get('page')).toBe('2');
    expect(sentParams.get('q')).toBe('pro max');
  });

  it('handles collection categoryExists, categoryId qualifiers, filter-only collections, and department+brand collection routes', async () => {
    const { calls, load } = createLoaderHarness((ep, kind) => {
      if (ep.includes('category=missing')) {
        return { ok: true, data: { categoryExists: false, products: [] } };
      }
      return {
        ok: true,
        data: {
          ...(kind === 'collection' ? { categoryExists: true } : {}),
          title: 'Matched Collection',
          products: [SAMPLE_PRODUCT],
        },
      };
    });

    expect(
      (
        await load(
          { view: 'collection', params: { category: 'missing' } },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);

    // Filter-only collection (/:brand) uses 'search' kind without false categoryExists 404
    const brandOnly = await load(
      { view: 'collection', params: { brand: 'Apple' } },
      new URLSearchParams()
    );
    expect(brandOnly.status).toBe(200);
    expect(calls[1]?.kind).toBe('search');
    expect(new URL(calls[1]?.ep ?? '').searchParams.get('category')).toBeNull();

    // Supported category-plus-filters multi-param collection (/collections/:department/:brand/:condition) selects all and enforces categoryExists
    const catPlusBrand = await load(
      {
        view: 'collection',
        params: { department: 'smartphones', brand: 'Apple', condition: 'New' },
      },
      new URLSearchParams()
    );
    expect(catPlusBrand.status).toBe(200);
    expect(calls[2]?.kind).toBe('collection');
    expect(new URL(calls[2]?.ep ?? '').searchParams.get('category')).toBe(
      'smartphones'
    );
    expect(new URL(calls[2]?.ep ?? '').searchParams.get('brand')).toBe('Apple');
    expect(new URL(calls[2]?.ep ?? '').searchParams.get('condition')).toBe(
      'New'
    );

    // :categoryId queries ?categoryId= (not ?category=)
    const byCatId = await load(
      { view: 'collection', params: { categoryId: 'cat-phones-uuid' } },
      new URLSearchParams()
    );
    expect(byCatId.status).toBe(200);
    expect(calls[3]?.kind).toBe('collection');
    expect(new URL(calls[3]?.ep ?? '').searchParams.get('category')).toBeNull();
    expect(new URL(calls[3]?.ep ?? '').searchParams.get('categoryId')).toBe(
      'cat-phones-uuid'
    );

    // /collections/all sentinel omits category=all and categoryExists requirement
    const allCol = await load(
      { view: 'collection', params: { handle: 'all' } },
      new URLSearchParams('category=all')
    );
    expect(allCol.status).toBe(200);
    expect(calls[4]?.ep).toBe('https://catalog.baci.internal/v1/search');
    expect(calls[4]?.kind).toBe('search');
  });

  it('queries and enforces simultaneous productId + slug + sku, categoryId qualifiers, brand/condition filters, and variant existence', async () => {
    const { calls, load } = createLoaderHarness(() => ({
      ok: true,
      data: { product: SAMPLE_PRODUCT },
    }));

    // Simultaneous productId + productSlug + sku: all 3 sent in query, and mismatched productId returns 404
    const wrongId = await load(
      {
        view: 'product',
        params: {
          productId: 'wrong-id',
          productSlug: 'iphone-16',
          sku: 'APL-16-128',
        },
      },
      new URLSearchParams()
    );
    expect(wrongId.status).toBe(404);
    const multiQuery = new URL(calls[0]?.ep ?? '').searchParams;
    expect(multiQuery.get('productId')).toBe('wrong-id');
    expect(multiQuery.get('productSlug')).toBe('iphone-16');
    expect(multiQuery.get('sku')).toBe('APL-16-128');

    // Mismatched SKU even when slug matches -> 404
    expect(
      (
        await load(
          {
            view: 'product',
            params: { productSlug: 'iphone-16', sku: 'WRONG-SKU' },
          },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);

    // Mismatched :categoryId -> 404; matching :categoryId -> 200
    expect(
      (
        await load(
          {
            view: 'product',
            params: { categoryId: 'wrong-cat-id', productSlug: 'iphone-16' },
          },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);
    expect(
      (
        await load(
          {
            view: 'product',
            params: { categoryId: 'cat-phones-uuid', productSlug: 'iphone-16' },
          },
          new URLSearchParams()
        )
      ).status
    ).toBe(200);

    // Nonexistent :variantId or mismatched :brand / :condition -> 404; valid all-matched -> 200
    expect(
      (
        await load(
          {
            view: 'product',
            params: { productSlug: 'iphone-16', variantId: 'missing-var' },
          },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);
    const baseMatch = {
      productId: 'prod-16',
      productSlug: 'iphone-16',
      sku: 'APL-16-128',
      brand: 'Apple',
      condition: 'New',
      variantId: 'var-128',
    };
    expect(
      (
        await load(
          { view: 'product', params: { ...baseMatch, brand: 'Samsung' } },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);
    expect(
      (
        await load(
          {
            view: 'product',
            params: { ...baseMatch, condition: 'Refurbished' },
          },
          new URLSearchParams()
        )
      ).status
    ).toBe(404);
    expect(
      (
        await load(
          { view: 'product', params: baseMatch },
          new URLSearchParams()
        )
      ).status
    ).toBe(200);

    const customParamWithTrailingQuals = await load(
      {
        view: 'product',
        params: { device: 'iphone-16', brand: 'Apple', condition: 'New' },
      },
      new URLSearchParams()
    );
    expect(customParamWithTrailingQuals.status).toBe(200);
    expect(
      new URL(calls.at(-1)?.ep ?? '').searchParams.get('productSlug')
    ).toBe('iphone-16');
  });
});
