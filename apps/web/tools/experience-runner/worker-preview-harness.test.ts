import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from './storefront-compiler-bridge';
import { startWorkerPreviewHarness } from './worker-preview-harness';

const MERCHANT_A_ID = '11111111-1111-4111-8111-111111111111';

describe('worker-preview-harness', () => {
  it('renders SSR HTML + True-404 inside zero-binding Miniflare and rejects cross-tenant or revoked preview access', async () => {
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
          { path: 'styles.css', content: '@import "tailwindcss";' },
          {
            path: 'app.tsx',
            content: `
              import './styles.css';
              import { defineStorefront } from '@baci/experience-sdk';
              export default defineStorefront({
                routes: [
                  { path: '/', view: 'home' },
                  { path: '/products/[productSlug]', view: 'product' },
                ],
                views: {
                  home: ({ products }) => (
                    <main className="p-6">
                      <h1>Orbit Live Preview</h1>
                      <p>Items: {products.map((p) => p.name).join(', ')}</p>
                    </main>
                  ),
                  product: ({ productDetail }) => (
                    <main className="p-6">
                      <h1>{productDetail?.name}</h1>
                    </main>
                  ),
                },
              });
            `,
          },
        ],
        packages: [
          { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
        ],
        routes: [
          { path: '/', view: 'home' },
          { path: '/products/[productSlug]', view: 'product' },
        ],
        assets: [],
        capabilities: ['catalog.read'],
      },
    });

    let active = true;
    const anonClient = {
      rpc: vi.fn(async (fnName: string, args: Record<string, unknown>) => {
        if (fnName === 'search_edge_storefront_catalog') {
          return {
            data: {
              merchantId: MERCHANT_A_ID,
              generation: 1,
              availabilityGeneration: 1,
              title: 'Orbit Catalog',
              categoryExists: true,
              products: [
                {
                  id: 'prod-orbit-1',
                  slug: 'orbit-pro-x',
                  name: 'Orbit Pro X 256GB',
                  price: 850000,
                  priceNgn: 850000,
                  currency: 'NGN',
                  inStock: true,
                  available: true,
                  variants: [
                    {
                      id: 'var-obs-256',
                      label: '256GB Obsidian',
                      price: 850000,
                      priceNgn: 850000,
                      inStock: true,
                      available: true,
                    },
                  ],
                },
              ],
              facets: { brands: [], conditions: [], totalMatches: 1 },
            },
            error: null,
          };
        }
        if (
          fnName === 'get_edge_storefront_product' &&
          args.p_product_slug === 'orbit-pro-x'
        ) {
          return {
            data: {
              merchantId: MERCHANT_A_ID,
              generation: 1,
              availabilityGeneration: 1,
              product: {
                id: 'prod-orbit-1',
                slug: 'orbit-pro-x',
                name: 'Orbit Pro X 256GB',
                price: 850000,
                priceNgn: 850000,
                currency: 'NGN',
                inStock: true,
                available: true,
                variants: [
                  {
                    id: 'var-obs-256',
                    label: '256GB Obsidian',
                    price: 850000,
                    priceNgn: 850000,
                    inStock: true,
                    available: true,
                  },
                ],
              },
            },
            error: null,
          };
        }
        return {
          data: {
            merchantId: MERCHANT_A_ID,
            generation: 1,
            availabilityGeneration: 1,
            product: null,
          },
          error: null,
        };
      }),
    } as unknown as SupabaseClient;

    const previewToken = 'preview-secret-merchant-a-token-1234';
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_A_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-merchant-a',
      previewToken,
      release,
      anonClient,
      isBindingActive: async () => active,
    });

    try {
      // Unauthenticated / missing preview token -> 404
      const unauth = await harness.fetch(
        new Request('https://orbit-gadgets.mybaci.store/')
      );
      expect(unauth.status).toBe(404);

      // Cross-tenant Merchant B actor -> 403
      const crossTenant = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`,
          { headers: { 'x-baci-preview-actor': 'owner-merchant-b' } }
        )
      );
      expect(crossTenant.status).toBe(403);

      // Authorized Merchant A preview -> 200 SSR HTML with live catalog item
      const okHome = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`
        )
      );
      expect(okHome.status).toBe(200);
      const html = await okHome.text();
      expect(html).toContain('Orbit Live Preview');
      expect(html).toContain('Orbit Pro X 256GB');

      // True-404 on unknown route and unknown product slug
      const missingRoute = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/nonexistent-page?preview_token=${previewToken}`
        )
      );
      expect(missingRoute.status).toBe(404);

      const missingPdp = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/products/missing-sku?preview_token=${previewToken}`
        )
      );
      expect(missingPdp.status).toBe(404);

      // Revoked binding -> 403
      active = false;
      const revoked = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`
        )
      );
      expect(revoked.status).toBe(403);
    } finally {
      await harness.close();
    }
  });
});
