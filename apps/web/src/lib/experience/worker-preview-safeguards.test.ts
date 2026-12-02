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
        rpc: vi.fn(async () => ({
          data: {
            merchantId: MERCHANT_ID,
            generation: 1,
            availabilityGeneration: 1,
            categoryExists: true,
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          },
          error: null,
        })),
      } as unknown as SupabaseClient,
    });
    try {
      const res = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${token}`
        )
      );
      expect(res.status).toBe(502);
      expect(harness.isDisposed()).toBe(true);
    } finally {
      await harness.close();
    }
  });

  it('marks bootstrap fallback incomplete on RPC errors and hydrates unpublished draft product_variants', async () => {
    const bootstrap = makeBootstrap();
    const failingRpc = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: 'UPSTREAM_RPC_TIMEOUT' },
      })),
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

    // Unpublished store with variant-bearing product: incomplete without product_variants, complete when hydrated
    const unpubClient = createBootstrapEdgeCatalogClient(
      MERCHANT_ID,
      bootstrap,
      {
        rpc: vi.fn(async () => ({
          data: {
            merchantId: MERCHANT_ID,
            generation: 0,
            availabilityGeneration: 0,
            categoryExists: false,
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          },
          error: null,
        })),
      }
    );
    const makeDb = (withVariants: boolean) => ({
      from: (table: string) => {
        const b = {
          select: () => b,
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
                      has_variants: true,
                    },
                  ],
                  error: null,
                }
              : table === 'product_variants' && withVariants
                ? {
                    data: [
                      {
                        id: 'v-512',
                        product_id: 'draft-var-p',
                        name: '512GB Titanium',
                        sku: 'DV-512',
                        price_override: 780000,
                        stock_quantity: 4,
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
      { merchantId: MERCHANT_ID, supabase: makeDb(false) as never },
      bootstrap,
      {},
      unpubClient
    );
    expect(missingVarsSnap.incomplete).toBe(true);

    const hydratedVarsSnap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID, supabase: makeDb(true) as never },
      bootstrap,
      {},
      unpubClient
    );
    expect(hydratedVarsSnap.incomplete).toBeUndefined();
    const draftProd = hydratedVarsSnap.products.find(
      (p) => p.id === 'draft-var-p'
    );
    expect(draftProd?.variants).toEqual([
      expect.objectContaining({
        id: 'v-512',
        label: '512GB Titanium',
        price: 780000,
        available: true,
        sku: 'DV-512',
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
    expect(assetEntries['catimg-fallback']).toBe(
      'https://output.baci-runtime.test/resource/merchant-declared-hero'
    );
    expect(assetEntries['catimg-fallback-2']).toBe(
      'https://output.baci-runtime.test/resource/assets/catimg-fallback-2'
    );
  });
});
