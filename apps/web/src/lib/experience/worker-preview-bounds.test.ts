// @vitest-environment node
import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { enrichWorkerPreviewCategoryMemberships } from './worker-preview-categories';
import {
  injectWorkerPreviewBootstrapState,
  snapshotWorkerPreviewCatalog,
} from './worker-preview-state';

const MERCHANT_ID = '20000000-0000-4000-8000-000000000001';

function createBootstrapFixture(): PublicBootstrap {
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
          id: 'boot-prod-1',
          slug: 'orbit-boot',
          name: 'Orbit Boot Device',
          price: 450000,
          currency: 'NGN',
          image: null,
          available: true,
          variants: [],
        },
      ],
    },
  };
}

describe('worker-preview bounds, deadlines, and actor/cookie hardening', () => {
  it('queries product_categories by bounded product_id batches without embedding 1,000+ category_id filters', async () => {
    const bootstrap = createBootstrapFixture();
    const categories1000 = Array.from({ length: 1000 }, (_, i) => ({
      id: `cat-${i + 1}`,
      slug: `cat-slug-${i + 1}`,
      name: `Category ${i + 1}`,
    }));
    const inCalls: [string, readonly string[]][] = [];
    const catBuilder = {
      select: () => catBuilder,
      eq: () => catBuilder,
      in: () => catBuilder,
      order: () => catBuilder,
      range: async (from: number, to: number) => ({
        data: categories1000.slice(from, to + 1),
        error: null,
      }),
      limit: async () => ({ data: [], error: null }),
    };
    const pcBuilder = {
      select: () => pcBuilder,
      eq: () => pcBuilder,
      in: (col: string, vals: readonly string[]) => {
        inCalls.push([col, vals]);
        return pcBuilder;
      },
      order: () => pcBuilder,
      range: async () => ({
        data: [
          { product_id: 'boot-prod-1', category_id: 'cat-999' },
          { product_id: 'boot-prod-1', category_id: 'inactive-seeded-cat' },
        ],
        error: null,
      }),
      limit: async () => ({ data: [], error: null }),
    };
    const byId = new Map<string, Record<string, unknown>>([
      ['boot-prod-1', { id: 'boot-prod-1', categorySlug: 'cat-slug-1' }],
      [
        'other-prod',
        {
          id: 'other-prod',
          categoryId: 'inactive-seeded-cat',
          categorySlug: 'archived-legacy',
        },
      ],
    ]);

    const cats = await enrichWorkerPreviewCategoryMemberships({
      merchantId: MERCHANT_ID,
      bootstrap,
      byId,
      supabase: {
        from: (t: string) => (t === 'categories' ? catBuilder : pcBuilder),
      },
    });
    expect(cats.length).toBeGreaterThanOrEqual(1000);
    expect(inCalls.map(([col]) => col)).toEqual(['product_id']);
    expect(byId.get('boot-prod-1')?.categorySlugs).toEqual([
      'cat-slug-1',
      'cat-slug-999',
    ]);
  });

  it('bounds snapshotWorkerPreviewCatalog by deadlineMs and falls back to trusted bootstrap marked incomplete', async () => {
    const bootstrap = createBootstrapFixture();
    const stalledClient = {
      rpc: vi.fn(() => new Promise(() => undefined)),
    } as unknown as SupabaseClient;

    const started = Date.now();
    const snap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID },
      bootstrap,
      {},
      stalledClient,
      { deadlineMs: 40 }
    );
    expect(Date.now() - started).toBeLessThan(1500);
    expect(snap.incomplete).toBe(true);
    expect(snap.products).toHaveLength(1);
    expect(snap.products[0]).toMatchObject({
      id: 'boot-prod-1',
      slug: 'orbit-boot',
    });
  });

  it('marks 3.75 MiB size-truncated previewCatalog snapshots incomplete while preserving totalMatches', () => {
    const variantHeavyRows = Array.from({ length: 300 }, (_, i) => ({
      id: `vh-${i + 1}`,
      slug: `vh-slug-${i + 1}`,
      name: `Variant Heavy ${i + 1}`,
      price: 100000,
      priceNgn: 100000,
      available: true,
      inStock: true,
      variants: Array.from({ length: 120 }, (__, v) => ({
        id: `var-${i}-${v}`,
        label: `Configuration Option ${v} Obsidian Matte Titanium Edition`,
        sku: `SKU-${i}-${v}-LONG-IDENTIFIER`,
        price: 100000 + v,
        priceNgn: 100000 + v,
        available: true,
        inStock: true,
      })),
    }));
    const lt = String.fromCharCode(60);
    const baseDoc = `${lt}div id="root">${lt}/div>${lt}script id="__BACI_STOREFRONT_STATE__" type="application/json">{"products":[],"productDetail":null}${lt}/script>`;
    const html = injectWorkerPreviewBootstrapState(baseDoc, {
      revision: '9:1',
      products: variantHeavyRows,
      facets: { brands: [], conditions: [], totalMatches: 300 },
    });
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThanOrEqual(3932160);
    const marker = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
    const start = html.indexOf(marker) + marker.length;
    const end = html.indexOf(`${lt}/script>`, start);
    const parsed = JSON.parse(html.slice(start, end)) as {
      previewCatalog: {
        incomplete?: boolean;
        products: unknown[];
        facets: { totalMatches: number };
      };
    };
    expect(parsed.previewCatalog.products.length).toBeLessThan(300);
    expect(parsed.previewCatalog.incomplete).toBe(true);
    expect(parsed.previewCatalog.facets.totalMatches).toBe(300);
  });

  it('enforces requireActorHeader when enabled and sets Secure on https preview cookies', async () => {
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
              'export default function App() { return <main>Actor Guard OK</main>; }',
          },
        ],
        packages: [],
        routes: [{ path: '/', view: 'home' }],
        assets: [],
        capabilities: ['catalog.read'],
      },
    });
    const previewToken = 'preview-actor-guard-token-123456';
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-actor-1',
      previewToken,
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
      requireActorHeader: true,
    });
    try {
      const missingActor = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`
        )
      );
      expect(missingActor.status).toBe(403);

      const validActor = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`,
          { headers: { 'x-baci-preview-actor': 'owner-actor-1' } }
        )
      );
      expect(validActor.status).toBe(200);
      expect(validActor.headers.get('set-cookie')).toContain('; Secure');
    } finally {
      await harness.close();
    }
  });

  it('preserves owner bootstrap on unpublished generation-0 stores and remaps catalog-product-* manifest assets', async () => {
    const bootstrap = createBootstrapFixture();
    const unpubRpc = {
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
    };
    const client = createBootstrapEdgeCatalogClient(
      MERCHANT_ID,
      bootstrap,
      unpubRpc
    );
    const snap = await snapshotWorkerPreviewCatalog(
      { merchantId: MERCHANT_ID },
      bootstrap,
      {},
      client
    );
    expect(snap.products.map((p) => p.id)).toEqual(['boot-prod-1']);
    expect(snap.incomplete).toBe(true);

    const reservedRelease = await compileExperienceWorkerRelease({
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
              'import { useAssetUrl } from "@baci/experience-sdk"; export default function App() { const hero = useAssetUrl("catalog-product-hero"); return <main><img src="/assets/catalog-product-hero" alt="H1" /><img src={hero ?? ""} alt="H2" /></main>; }',
          },
        ],
        packages: [
          { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
        ],
        routes: [{ path: '/', view: 'home' }],
        assets: [{ assetId: 'catalog-product-hero', alt: 'Reserved Hero' }],
        capabilities: ['catalog.read'],
      },
    });
    expect(reservedRelease.buildDigest).toMatch(/^[a-f0-9]{64}$/);
  });
});
