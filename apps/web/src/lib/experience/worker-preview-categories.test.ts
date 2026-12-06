// @vitest-environment node
import type { PublicBootstrap } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { snapshotWorkerPreviewCatalog } from './worker-preview-state';

describe('worker-preview multi-category snapshot enrichment', () => {
  it('retains secondary product_categories memberships and active empty categories onto EmbeddedPreviewCatalog', async () => {
    const merchantId = '20000000-0000-4000-8000-000000000001';
    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      assets: {},
      capabilities: ['catalog.read'],
      currency: 'NGN',
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: '1:1',
      },
      catalog: {
        revision: '1:1',
        products: [
          {
            id: 'prod-1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            price: 850000,
            currency: 'NGN',
            image: null,
            available: true,
            variants: [],
          },
        ],
      },
    };

    const categoriesData = [
      { id: 'cat-phones', slug: 'phones', name: 'Phones' },
      { id: 'cat-sale', slug: 'sale', name: 'Flash Sale' },
      { id: 'cat-empty', slug: 'coming-soon', name: 'Coming Soon' },
    ];
    const longDescription = `${'A'.repeat(280)} titanium-vapor-chamber cooling architecture`;
    const productsData = [{ id: 'prod-1', description: longDescription }];

    const makeBuilder = (rows: unknown[]) => {
      const b = {
        select: () => b,
        eq: () => b,
        in: () => b,
        limit: async () => ({ data: rows, error: null }),
      };
      return b;
    };

    const mockClient = {
      rpc: vi.fn(async () => ({
        data: {
          merchantId,
          generation: 1,
          availabilityGeneration: 1,
          categoryExists: true,
          products: [
            {
              id: 'prod-new',
              slug: 'orbit-newest',
              name: 'Orbit Newest',
              categorySlug: 'phones',
              categoryId: 'cat-phones',
              price: 990000,
              priceNgn: 990000,
              available: true,
              inStock: true,
              variants: [],
            },
            {
              id: 'prod-1',
              slug: 'orbit-phone',
              name: 'Orbit Phone',
              categorySlug: 'phones',
              categoryId: 'cat-phones',
              price: 850000,
              priceNgn: 850000,
              available: true,
              inStock: true,
              variants: [],
            },
          ],
          facets: { brands: [], conditions: [], totalMatches: 2 },
        },
        error: null,
      })),
      from: vi.fn((table: string) =>
        table === 'categories'
          ? makeBuilder(categoriesData)
          : table === 'products'
            ? makeBuilder(productsData)
            : makeBuilder([{ product_id: 'prod-1', category_id: 'cat-sale' }])
      ),
    } as never;

    const snap = await snapshotWorkerPreviewCatalog(
      { merchantId },
      bootstrap,
      {},
      mockClient
    );

    expect(snap.products.map((p) => p.id)).toEqual(['prod-new', 'prod-1']);
    expect(snap.products[1]).toMatchObject({
      id: 'prod-1',
      categorySlug: 'phones',
      categoryId: 'cat-phones',
      description: longDescription,
      categorySlugs: expect.arrayContaining(['phones', 'sale']),
      categoryIds: expect.arrayContaining(['cat-phones', 'cat-sale']),
    });
    expect(snap.incomplete).toBeUndefined();
    expect(snap.categories).toEqual(
      expect.arrayContaining([
        { id: 'cat-phones', slug: 'phones', name: 'Phones' },
        { id: 'cat-sale', slug: 'sale', name: 'Flash Sale' },
        { id: 'cat-empty', slug: 'coming-soon', name: 'Coming Soon' },
      ])
    );
  });

  it('degrades gracefully when clients omit from, throw, or return category/product_categories errors', async () => {
    const { enrichWorkerPreviewCategoryMemberships } = await import(
      './worker-preview-categories'
    );
    const merchantId = '20000000-0000-4000-8000-000000000001';
    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      assets: {},
      capabilities: ['catalog.read'],
      currency: 'NGN',
      route: {
        epoch: 1,
        routeId: 'collection',
        canonicalPath: '/collections/sale',
        params: { handle: 'sale' },
        publicDataRevision: '1:1',
      },
      catalog: {
        revision: '1:1',
        products: [
          {
            id: 'prod-1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            price: 850000,
            currency: 'NGN',
            image: null,
            available: true,
            variants: [],
          },
        ],
      },
    };
    const byId = new Map<string, Record<string, unknown>>([
      ['prod-1', { id: 'prod-1', categorySlug: 'phones' }],
    ]);

    // 1. RPC-only client without from -> preserves route + primary category without throwing
    const noFromCats = await enrichWorkerPreviewCategoryMemberships({
      merchantId,
      bootstrap,
      byId,
      anonClient: { rpc: vi.fn() } as never,
    });
    expect(noFromCats.map((c) => c.slug)).toEqual(
      expect.arrayContaining(['sale', 'phones'])
    );

    // 2. Throwing anonClient.from falls back to supabase client where product_categories returns an error
    const errBuilder = (data: unknown, error: unknown) => {
      const b = {
        select: () => b,
        eq: () => b,
        in: () => b,
        limit: async () => ({ data, error }),
      };
      return b;
    };
    const partialCats = await enrichWorkerPreviewCategoryMemberships({
      merchantId,
      bootstrap,
      byId,
      anonClient: {
        from: () => {
          throw new Error('DB_UNAVAILABLE');
        },
      } as never,
      supabase: {
        from: (t: string) =>
          t === 'categories'
            ? errBuilder(
                [{ id: 'cat-deals', slug: 'deals', name: 'Deals' }],
                null
              )
            : errBuilder(null, { message: 'RLS_DENIED' }),
      },
    });
    expect(partialCats).toEqual(
      expect.arrayContaining([
        { id: 'cat-deals', slug: 'deals', name: 'Deals' },
      ])
    );

    // 3. Multi-page categories (>200 rows) retain empty categories beyond page 1
    const page1 = Array.from({ length: 200 }, (_, i) => ({
      id: `cat-${i + 1}`,
      slug: `slug-${i + 1}`,
      name: `Cat ${i + 1}`,
    }));
    const page2 = [{ id: 'cat-201', slug: 'overflow-empty', name: 'Overflow' }];
    const pagedBuilder = {
      select: () => pagedBuilder,
      eq: () => pagedBuilder,
      in: () => pagedBuilder,
      order: () => pagedBuilder,
      range: async (from: number) => ({
        data: from === 0 ? page1 : page2,
        error: null,
      }),
      limit: async () => ({ data: [], error: null }),
    };
    const pagedCats = await enrichWorkerPreviewCategoryMemberships({
      merchantId,
      bootstrap,
      byId: new Map(),
      supabase: {
        from: (t: string) =>
          t === 'categories' ? pagedBuilder : errBuilder([], null),
      },
    });
    expect(pagedCats).toEqual(
      expect.arrayContaining([
        { id: 'cat-201', slug: 'overflow-empty', name: 'Overflow' },
      ])
    );

    // 4. 300 products x 16,384-char descriptions stay bounded under PreviewVault's 4 MiB HTML limit
    const { injectWorkerPreviewBootstrapState } = await import(
      './worker-preview-state'
    );
    const { createPreviewVault } = await import('./preview-service');
    const { digestBytes } = await import('./manifest-digest');
    const hugeDesc = `<p>${'Spec & detail '.repeat(1200)}</p>`.slice(0, 16384);
    const rows300 = Array.from({ length: 300 }, (_, i) => ({
      id: `bulk-${i + 1}`,
      slug: `bulk-slug-${i + 1}`,
      name: `Bulk Device ${i + 1}`,
      price: 50000,
      priceNgn: 50000,
      available: true,
      inStock: true,
      description: hugeDesc,
      variants: [],
    }));
    const lt = String.fromCharCode(60);
    const baseDoc = `${lt}div id="root">${lt}/div>${lt}script id="__BACI_STOREFRONT_STATE__" type="application/json">{"products":[],"productDetail":null}${lt}/script>`;
    const vault = createPreviewVault({
      origin: 'https://output.baci-runtime.test',
      now: Date.now,
      isActive: async () => true,
    });
    const jsBuf = Buffer.from('export default 1;');
    const ref = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId,
      bindingId: '30000000-0000-4000-8000-000000000001',
      buildDigest: 'a'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: jsBuf,
          digest: digestBytes(jsBuf),
        },
      ],
    });
    const consumed = await vault.consumePrerender(
      '10000000-0000-4000-8000-000000000001',
      ref,
      async () => {
        const html = injectWorkerPreviewBootstrapState(baseDoc, {
          revision: '1',
          products: rows300,
          facets: { brands: [], conditions: [], totalMatches: 300 },
        });
        expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(4194304);
        return html;
      }
    );
    expect(consumed.src).toContain('/resource/');
  });
});
