import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const MERCHANT_A = '11111111-1111-4111-8111-111111111111';
const PRODUCT_1 = '22222222-2222-4222-8222-222222222222';
const VARIANT_1 = '33333333-3333-4333-8333-333333333333';

async function bundleOutboundWorker(port: number): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import outboundWorker from './worker.ts';
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const req = new Request(input, init);
          const u = new URL(req.url);
          if (u.origin === 'https://orbit-test.supabase.co') {
            return realFetch(new Request('http://127.0.0.1:${port}' + u.pathname + u.search, req));
          }
          return realFetch(req);
        };
        export default outboundWorker;
      `,
      resolveDir: here,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    write: false,
  });
  return result.outputFiles[0]?.text ?? '';
}

describe('baci-storefront-outbound workerd runtime (Miniflare)', () => {
  it('blocks external SSRF egress, pins p_merchant_id to env.merchantId, and runs Strategy B MISS -> HIT -> OVERLAY', async () => {
    let availabilityGen = 1;
    let inStockState = true;
    let availabilityHttpStatus = 200;
    let malformedAvailabilityOverride: { value: unknown } | null = null;
    const rpcCalls: Array<{ rpc: string; body: Record<string, unknown> }> = [];

    const mockSupabase = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
        string,
        unknown
      >;
      const rpc = (req.url ?? '').replace('/rest/v1/rpc/', '');
      rpcCalls.push({ rpc, body });

      if (rpc === 'get_edge_storefront_availability') {
        if (availabilityHttpStatus !== 200) {
          res.writeHead(availabilityHttpStatus, {
            'content-type': 'application/json',
          });
          res.end(JSON.stringify({ message: 'upstream_unavailable' }));
          return;
        }
        if (malformedAvailabilityOverride) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(malformedAvailabilityOverride.value));
          return;
        }
        const ids = Array.isArray(body.p_product_ids) ? body.p_product_ids : [];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            merchantId: body.p_merchant_id,
            generation: availabilityGen === 0 ? 0 : 1,
            availabilityGeneration: availabilityGen,
            products:
              ids.length === 0
                ? []
                : [
                    {
                      id: PRODUCT_1,
                      inStock: inStockState,
                      available: inStockState,
                      has_variants: true,
                      requiresVariant: true,
                      variants: [
                        {
                          id: VARIANT_1,
                          inStock: inStockState,
                          available: inStockState,
                        },
                      ],
                    },
                  ],
          })
        );
        return;
      }

      if (rpc === 'get_edge_storefront_product') {
        const manyVariants = [
          ...Array.from({ length: 105 }, (_, i) => ({
            id: `v-stock-${i}`,
            sku: `SKU-S-${i}`,
            label: `Opt ${i}`,
            priceNgn: 900_000,
            inStock: true,
            available: true,
          })),
          {
            id: 'v-deep-115',
            sku: 'SKU-DEEP-115',
            label: 'Deep Pinned 1TB',
            priceNgn: 1_200_000,
            inStock: false,
            available: false,
          },
          {
            id: 'v-deep-116',
            sku: 'SKU-DEEP-116',
            label: 'Deep Pinned 2TB',
            priceNgn: 1_500_000,
            inStock: false,
            available: false,
          },
        ];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            merchantId: body.p_merchant_id,
            generation: availabilityGen === 0 ? 0 : 1,
            availabilityGeneration: availabilityGen,
            product: {
              id: PRODUCT_1,
              slug: 'orbit-pro',
              name: 'Orbit Pro',
              priceNgn: 900_000,
              inStock: true,
              available: true,
              has_variants: true,
              requiresVariant: true,
              variants: manyVariants,
            },
          })
        );
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          merchantId: body.p_merchant_id,
          generation: 1,
          availabilityGeneration: availabilityGen,
          products: [
            {
              id: PRODUCT_1,
              slug: 'orbit-pro',
              name: 'Orbit Pro',
              price: 900_000,
              priceNgn: 900_000,
              cost_price: 600_000,
              inStock: true,
              available: true,
              has_variants: true,
              requiresVariant: true,
              variants: [
                {
                  id: VARIANT_1,
                  label: '256GB',
                  price: 900_000,
                  priceNgn: 900_000,
                  cost_price: 590_000,
                  inStock: true,
                  available: true,
                },
              ],
            },
          ],
          facets: { brands: [], conditions: [], totalMatches: 1 },
        })
      );
    });

    await new Promise<void>((resolve) =>
      mockSupabase.listen(0, '127.0.0.1', resolve)
    );
    let mf: Miniflare | undefined;

    try {
      const addr = mockSupabase.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      mf = new Miniflare({
        modules: [
          {
            type: 'ESModule',
            path: 'worker.mjs',
            contents: await bundleOutboundWorker(port),
          },
        ],
        compatibilityDate: '2026-07-29',
        bindings: {
          SUPABASE_URL: 'https://orbit-test.supabase.co',
          SUPABASE_ANON_KEY: 'anon-public-key',
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit-gadgets',
        },
      });

      // 1. External egress is blocked fail-closed (403)
      const ssrf = await mf.dispatchFetch('https://evil.example.com/exfil');
      expect(ssrf.status).toBe(403);

      // 2. First catalog request: MISS + spoofed ?merchantId= ignored + cost_price stripped
      const missRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=orbit&merchantId=99999999-9999-4999-8999-999999999999'
      );
      expect(missRes.status).toBe(200);
      expect(missRes.headers.get('x-baci-edge-cache')).toBe('MISS');
      const missBody = await missRes.text();
      expect(missBody).not.toContain('cost_price');
      expect(rpcCalls.every((c) => c.body.p_merchant_id === MERCHANT_A)).toBe(
        true
      );

      // 3. Second request at unchanged generation: HIT (no search RPC call)
      const beforeHitCalls = rpcCalls.filter(
        (c) => c.rpc === 'search_edge_storefront_catalog'
      ).length;
      const hitRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=orbit'
      );
      expect(hitRes.headers.get('x-baci-edge-cache')).toBe('HIT');
      expect(
        rpcCalls.filter((c) => c.rpc === 'search_edge_storefront_catalog')
          .length
      ).toBe(beforeHitCalls);

      // 4. Stock write increments availabilityGeneration -> OVERLAY updates stock without structural re-fetch
      availabilityGen = 2;
      inStockState = false;
      const overlayRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=orbit'
      );
      expect(overlayRes.headers.get('x-baci-edge-cache')).toBe('OVERLAY');
      const overlayJson = (await overlayRes.json()) as {
        availabilityGeneration: number;
        products: Array<{ available: boolean }>;
      };
      expect(overlayJson.availabilityGeneration).toBe(2);
      expect(overlayJson.products[0]?.available).toBe(false);
      expect(
        rpcCalls.filter((c) => c.rpc === 'search_edge_storefront_catalog')
          .length
      ).toBe(beforeHitCalls);

      // 5. Pages beyond the 200-page RPC ceiling return sanitized search envelope shape with live generation values and empty products
      const page250Res = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=orbit&page=250'
      );
      expect(page250Res.status).toBe(200);
      expect(await page250Res.json()).toMatchObject({
        merchantId: MERCHANT_A,
        generation: 1,
        availabilityGeneration: 2,
        title: null,
        categoryExists: true,
        products: [],
      });

      // 6. >100-variant product lookup preserves preferredVariantId pinning across MISS -> HIT -> OVERLAY
      const pdpUrl =
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro&variantId=v-deep-115';
      const pdpMiss = await mf.dispatchFetch(pdpUrl);
      expect(pdpMiss.headers.get('x-baci-edge-cache')).toBe('MISS');
      const missVariants = (
        (await pdpMiss.json()) as {
          product: { variants: Array<{ id: string }> };
        }
      ).product.variants;
      expect(missVariants).toHaveLength(100);
      expect(missVariants[0]?.id).toBe('v-deep-115');

      const pdpHit = await mf.dispatchFetch(pdpUrl);
      expect(pdpHit.headers.get('x-baci-edge-cache')).toBe('HIT');
      const hitVariants = (
        (await pdpHit.json()) as {
          product: { variants: Array<{ id: string }> };
        }
      ).product.variants;
      expect(hitVariants[0]?.id).toBe('v-deep-115');

      availabilityGen = 3;
      const pdpOverlay = await mf.dispatchFetch(pdpUrl);
      expect(pdpOverlay.headers.get('x-baci-edge-cache')).toBe('OVERLAY');
      const overlayVariants = (
        (await pdpOverlay.json()) as {
          product: { variants: Array<{ id: string }> };
        }
      ).product.variants;
      expect(overlayVariants[0]?.id).toBe('v-deep-115');

      // 6b. Two-request preferred-SKU test on the same >100-variant product never serves an envelope missing the second SKU
      const sku115Res = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro&sku=SKU-DEEP-115'
      );
      expect(sku115Res.headers.get('x-baci-edge-cache')).toBe('MISS');
      const sku115Vars = (
        (await sku115Res.json()) as {
          product: { variants: Array<{ sku: string }> };
        }
      ).product.variants;
      expect(sku115Vars[0]?.sku).toBe('SKU-DEEP-115');
      expect(sku115Vars.some((v) => v.sku === 'SKU-DEEP-116')).toBe(false);

      const sku116Miss = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro&sku=sku-deep-116'
      );
      expect(sku116Miss.headers.get('x-baci-edge-cache')).toBe('MISS');
      const sku116Vars = (
        (await sku116Miss.json()) as {
          product: { variants: Array<{ sku: string }> };
        }
      ).product.variants;
      expect(sku116Vars[0]?.sku).toBe('SKU-DEEP-116');

      const sku116Hit = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro&sku=SKU-DEEP-116'
      );
      expect(sku116Hit.headers.get('x-baci-edge-cache')).toBe('HIT');
      expect(
        (
          (await sku116Hit.json()) as {
            product: { variants: Array<{ sku: string }> };
          }
        ).product.variants[0]?.sku
      ).toBe('SKU-DEEP-116');

      // 7. Unpublish sentinel (generation=0, availabilityGeneration=0) never serves warm generation=1 Cache HIT
      availabilityGen = 0;
      const unpubRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=orbit'
      );
      expect(unpubRes.headers.get('x-baci-edge-cache')).toBe('UNPUBLISHED');
      expect(
        ((await unpubRes.json()) as { products: unknown[] }).products
      ).toEqual([]);

      // 8. Malformed availability RPC envelopes ({} or null) fail closed with 502 instead of defaulting to generation 1
      for (const badPayload of [{}, null]) {
        malformedAvailabilityOverride = { value: badPayload };
        const beforeCount = rpcCalls.length;
        const badRes = await mf.dispatchFetch(
          'https://catalog.baci.internal/v1/search?q=orbit'
        );
        expect(badRes.status).toBe(502);
        expect(rpcCalls.slice(beforeCount).map((c) => c.rpc)).toEqual([
          'get_edge_storefront_availability',
        ]);
      }

      // 9. Intentional fail-closed posture: when Supabase availability RPC returns 500, fails closed with 502 even if a generation=1 HIT is warm in caches.default
      malformedAvailabilityOverride = null;
      availabilityHttpStatus = 500;
      const outageWithWarmCacheRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro&sku=SKU-DEEP-116'
      );
      expect(outageWithWarmCacheRes.status).toBe(502);
    } finally {
      if (mf) await mf.dispose();
      await new Promise<void>((resolve) => mockSupabase.close(() => resolve()));
    }
  });
});
