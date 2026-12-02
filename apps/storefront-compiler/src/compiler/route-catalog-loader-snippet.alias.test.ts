import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRouteCatalogLoaderSnippet } from './route-catalog-loader-snippet';
import { buildSsrCatalogProjectionSnippet } from './ssr-catalog-projection';

type RouteCatalogLoaderFn = (
  route: {
    view: string;
    params: Record<string, string>;
    isCategorizedAlias?: boolean;
  } | null,
  sp: URLSearchParams
) => Promise<{
  status: number;
  view: string;
  title: string;
  productDetail: Record<string, unknown> | null;
}>;

function createAliasLoaderHarness(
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
    throw new Error('Expected loadDeclaredRouteCatalog');
  }
  return { calls, load: ctx.load };
}

describe('route-catalog-loader-snippet categorized PDP secondary memberships', () => {
  const primaryPhonesProduct = {
    id: 'prod-orbit',
    slug: 'orbit-phone',
    name: 'Orbit Phone',
    categorySlug: 'phones',
    categoryId: 'cat-phones-id',
    priceNgn: 450000,
    inStock: true,
    variants: [],
  };

  it('accepts secondary product_categories memberships on categorized PDP aliases and explicit categorySlugs projections', async () => {
    const { calls, load } = createAliasLoaderHarness((ep) => {
      const sp = new URL(ep).searchParams;
      const cat = sp.get('category');
      if (cat === 'sale') {
        return { ok: true, data: { product: primaryPhonesProduct } };
      }
      if (cat === 'deals') {
        return {
          ok: true,
          data: {
            product: {
              ...primaryPhonesProduct,
              categorySlugs: ['phones', 'deals'],
            },
          },
        };
      }
      return { ok: true, data: { product: null } };
    });

    // 1. Categorized PDP alias (/sale/orbit-phone) where SQL verified secondary membership and projected primary categorySlug 'phones'
    const aliasRes = await load(
      {
        view: 'product',
        params: { categorySlug: 'sale', handle: 'orbit-phone' },
        isCategorizedAlias: true,
      },
      new URLSearchParams()
    );
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.productDetail?.slug).toBe('orbit-phone');
    expect(new URL(calls[0]?.ep ?? '').searchParams.get('category')).toBe(
      'sale'
    );

    // 2. Explicit categorized route (/collections/deals/products/orbit-phone) with categorySlugs membership
    const explicitSecondary = await load(
      {
        view: 'product',
        params: { category: 'deals', slug: 'orbit-phone' },
      },
      new URLSearchParams()
    );
    expect(explicitSecondary.status).toBe(200);
    expect(explicitSecondary.productDetail?.categorySlugs).toEqual([
      'phones',
      'deals',
    ]);

    // 3. Unmatched category alias (/laptops/orbit-phone) returns 404 when upstream returns null
    const unmatchedAlias = await load(
      {
        view: 'product',
        params: { categorySlug: 'laptops', handle: 'orbit-phone' },
        isCategorizedAlias: true,
      },
      new URLSearchParams()
    );
    expect(unmatchedAlias.status).toBe(404);
  });

  it('treats [id] as an explicit productId alias and propagates variantId to /v1/product', async () => {
    const { calls, load } = createAliasLoaderHarness((ep) => {
      const sp = new URL(ep).searchParams;
      if (sp.get('productId') === 'prod-orbit' && !sp.get('productSlug')) {
        return { ok: true, data: { product: primaryPhonesProduct } };
      }
      if (
        sp.get('productSlug') === 'orbit-phone' &&
        sp.get('variantId') === 'var-140'
      ) {
        return {
          ok: true,
          data: {
            product: {
              ...primaryPhonesProduct,
              variants: [
                {
                  id: 'var-140',
                  label: '1TB',
                  priceNgn: 500000,
                  inStock: false,
                },
              ],
            },
          },
        };
      }
      return { ok: true, data: { product: null } };
    });

    const byId = await load(
      { view: 'product', params: { id: 'prod-orbit' } },
      new URLSearchParams()
    );
    expect(byId.status).toBe(200);
    expect(byId.productDetail?.id).toBe('prod-orbit');
    expect(new URL(calls[0]?.ep ?? '').searchParams.get('productId')).toBe(
      'prod-orbit'
    );
    expect(
      new URL(calls[0]?.ep ?? '').searchParams.get('productSlug')
    ).toBeNull();

    const byVariant = await load(
      {
        view: 'product',
        params: { slug: 'orbit-phone', variantId: 'var-140' },
      },
      new URLSearchParams()
    );
    expect(byVariant.status).toBe(200);
    expect(new URL(calls[1]?.ep ?? '').searchParams.get('variantId')).toBe(
      'var-140'
    );
  });
});
