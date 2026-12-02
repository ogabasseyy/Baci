// @vitest-environment node
import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { retainWorkerPreviewCatalogImages } from './worker-preview-catalog-images';
import { snapshotWorkerPreviewCatalog } from './worker-preview-state';

const MERCHANT_ID = '20000000-0000-4000-8000-000000000001';

function makeRpcPayload(generation: number, totalMatches = 0) {
  return {
    data: {
      merchantId: MERCHANT_ID,
      generation,
      availabilityGeneration: generation,
      categoryExists: generation > 0,
      products: [],
      facets: { brands: [], conditions: [], totalMatches },
    },
    error: null,
  };
}

function makeBootstrap(): PublicBootstrap {
  return {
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
          id: 'boot-1',
          slug: 'boot-item',
          name: 'Boot Item',
          price: 100000,
          currency: 'NGN',
          image: null,
          available: true,
          variants: [],
        },
      ],
    },
  };
}

describe('worker-preview streaming bounds, RPC fallbacks, variants, and asset collision guards', () => {
  it('rejects >4 MiB Worker preview responses with 502 and disposes the runtime', async () => {
    const release = await compileExperienceWorkerRelease({
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      manifest: {
        format: 'baci.experience/v2',
        runtime: 'react-browser-sandbox/v1',
        sdkVersion: 'commerce-bridge/v1',
        entry: 'app.tsx',
        files: [
          {
            path: 'app.tsx',
            content:
              'export default function App() { return <main>{"X".repeat(5 * 1024 * 1024)}</main>; }',
          },
        ],
        packages: [],
        routes: [{ path: '/', view: 'home' }],
        assets: [],
        capabilities: ['catalog.read'],
      },
    });
    const token = 'preview-oversized-body-token-1234';
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      previewToken: token,
      release,
      anonClient: {
        rpc: vi.fn(async () => makeRpcPayload(1)),
      } as unknown as SupabaseClient,
    });
    try {
      const base = `https://orbit-gadgets.mybaci.store/?preview_token=${token}`;
      const postRes = await harness.fetch(
        new Request(base, { method: 'POST' })
      );
      expect(postRes.status).toBe(405);
      const res = await harness.fetch(new Request(base));
      expect(res.status).toBe(502);
      expect(harness.isDisposed()).toBe(true);
    } finally {
      await harness.close();
    }
  });

  it('marks bootstrap fallback incomplete on RPC errors and hydrates unpublished draft product_variants', async () => {
    const bootstrap = makeBootstrap();
    const failingRpc = {
      rpc: vi.fn(async () => ({ data: null, error: { message: 'TIMEOUT' } })),
    };
    const fallbackClient = createBootstrapEdgeCatalogClient(
      MERCHANT_ID,
      bootstrap,
      failingRpc
    );
    const failedSnap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID },
      bootstrap,
      {},
      fallbackClient
    );
    expect(failedSnap.incomplete).toBe(true);
    expect(failedSnap.products.map((p) => p.id)).toEqual(['boot-1']);

    // Published RPC succeeds, but categories or products description query errors -> incomplete
    for (const brokenTable of ['categories', 'products']) {
      const errQ = (table: string) => ({
        select: () => errQ(table),
        eq: () => errQ(table),
        in: () => errQ(table),
        limit: async () =>
          table === brokenTable
            ? { data: null, error: { message: 'QUERY_ERR' } }
            : { data: [], error: null },
      });
      const errSnap = await snapshotWorkerPreviewCatalog(
        { merchantId: MERCHANT_ID },
        bootstrap,
        {},
        {
          rpc: vi.fn(async () => makeRpcPayload(1, 1)),
          from: vi.fn(errQ),
        } as never
      );
      expect(errSnap.incomplete).toBe(true);
    }

    // Unpublished store with variant-bearing product: uses canonical get_storefront_product_variants RPC
    const unpubClient = createBootstrapEdgeCatalogClient(
      MERCHANT_ID,
      bootstrap,
      { rpc: vi.fn(async () => makeRpcPayload(0)) }
    );
    const queriedTables: string[] = [];
    const makeDb = (variantRpcFails: boolean) => ({
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'get_storefront_product_variants') {
          if (variantRpcFails)
            return { data: null, error: { message: 'VARIANT_RPC_ERROR' } };
          return {
            data: [
              {
                id: 'v-512',
                product_id: 'draft-var-p',
                attributes: { storage: '512GB', color: 'Titanium' },
                condition: 'new',
                sku: 'DV-512',
                price_override: 780000,
                stock_quantity: 0,
                effective_policy: 'serialized_then_unlimited',
                available_units: 0,
              },
              {
                id: 'v-strict-oos',
                product_id: 'draft-var-p',
                attributes: {},
                condition: 'Open Box',
                sku: 'DV-OB',
                price_override: 690000,
                stock_quantity: 5,
                effective_policy: 'serialized_strict',
                available_units: 0,
              },
            ],
            error: null,
          };
        }
        if (fn === 'get_storefront_product_base_inventory')
          return { data: [], error: null };
        return { data: null, error: null };
      }),
      from: (table: string) => {
        queriedTables.push(table);
        const b = {
          select: (cols: string) => {
            expect(cols).not.toContain('product_variants');
            return b;
          },
          eq: () => b,
          in: () => b,
          order: () => b,
          range: async () =>
            table === 'products'
              ? {
                  data: [
                    {
                      id: 'draft-var-p',
                      name: 'Draft Variant Phone',
                      slug: 'draft-var-phone',
                      price: 700000,
                      manage_stock: true,
                      has_variants: true,
                    },
                  ],
                  error: null,
                }
              : { data: [], error: null },
          limit: async () => ({ data: [], error: null }),
        };
        return b;
      },
    });

    const missingVarsSnap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID, supabase: makeDb(true) as never },
      bootstrap,
      {},
      unpubClient
    );
    expect(missingVarsSnap.incomplete).toBe(true);

    queriedTables.length = 0;
    const hydratedVarsSnap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID, supabase: makeDb(false) as never },
      bootstrap,
      {},
      unpubClient
    );
    expect(queriedTables).not.toContain('product_variants');
    expect(hydratedVarsSnap.incomplete).toBeUndefined();
    const draftProd = hydratedVarsSnap.products.find(
      (p) => p.id === 'draft-var-p'
    );
    expect(draftProd?.available).toBe(true);
    expect(draftProd?.variants).toEqual([
      expect.objectContaining({
        id: 'v-512',
        label: 'Titanium / 512GB',
        price: 780000,
        available: true,
        sku: 'DV-512',
        storage: '512GB',
        color: 'Titanium',
      }),
      expect.objectContaining({
        id: 'v-strict-oos',
        label: 'Open Box',
        price: 690000,
        available: false,
        sku: 'DV-OB',
      }),
    ]);
  });

  it('allocates a non-colliding fallback ID when catimg-fallback is already a declared merchant asset', async () => {
    const assetEntries: Record<string, string> = {
      'catimg-fallback':
        'https://output.baci-runtime.test/resource/merchant-declared-hero',
    };
    const products = Array.from({ length: 26 }, (_, i) => ({
      id: `p-${i + 1}`,
      slug: `s-${i + 1}`,
      name: `P ${i + 1}`,
      imageUrl: `https://cdn.example.com/img-${i + 1}.jpg`,
      variants: [],
    }));
    await retainWorkerPreviewCatalogImages({
      html: '<div id="root"></div>',
      previewCatalog: {
        revision: '1',
        products,
        facets: { brands: [], conditions: [], totalMatches: 26 },
      },
      assetEntries,
      declaredAssetIds: new Set(['catimg-fallback']),
      registerAsset: ({ path }) => ({
        url: `https://output.baci-runtime.test/resource/${path}`,
      }),
      fetchCatalogImage: async () => ({
        bytes: new Uint8Array([137, 80, 78, 71]),
        mime: 'image/png',
      }),
    });
    expect(assetEntries['catimg-fallback']).toContain('merchant-declared-hero');
    expect(assetEntries['catimg-fallback-2']).toContain(
      '/assets/catimg-fallback-2'
    );
  });
});
