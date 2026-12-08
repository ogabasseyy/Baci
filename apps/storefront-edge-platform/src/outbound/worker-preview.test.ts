import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const MERCHANT_A = '11111111-1111-4111-8111-111111111111';
const DIGEST = 'c'.repeat(64);

async function bundlePreviewHarness(port: number): Promise<string> {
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
        export default {
          async fetch(request, env, ctx) {
            const u = new URL(request.url);
            if (u.pathname === '/__delete_preview_catalog') {
              await env.RELEASE_ASSETS.delete(
                'releases/${MERCHANT_A}/previews/${DIGEST}/catalog.json'
              );
              return new Response('deleted', { status: 200 });
            }
            if (u.pathname === '/__seed_preview_catalog') {
              const slugOverride = u.searchParams.get('slug') || 'unpublished-orbit';
              await env.RELEASE_ASSETS.put(
                'releases/${MERCHANT_A}/previews/${DIGEST}/catalog.json',
                JSON.stringify({
                  merchantId: '${MERCHANT_A}',
                  generation: 1,
                  availabilityGeneration: 1,
                  products: [
                    {
                      id: '22222222-2222-4222-8222-222222222222',
                      slug: slugOverride,
                      name: 'Unpublished Orbit Pro',
                      price: 750000,
                      priceNgn: 750000,
                      cost_price: 500000,
                      inStock: true,
                      available: true,
                      variants: [],
                    },
                  ],
                })
              );
              return new Response('seeded', { status: 200 });
            }
            const previewHeader = request.headers.get('x-test-preview');
            const mode =
              previewHeader === 'str'
                ? 'true'
                : previewHeader === '1';
            return outboundWorker.fetch(
              request,
              {
                ...env,
                isPreview: mode,
                buildDigest: '${DIGEST}',
              },
              ctx
            );
          },
        };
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

describe('baci-storefront-outbound unpublished preview catalog & cache isolation', () => {
  it('serves unpublished merchant catalog to preview Workers while keeping production Workers empty and cache-isolated', async () => {
    let simulateSupabase500 = false;
    const mockUnpublishedSupabase = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      if (simulateSupabase500) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'supabase outage' }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
        string,
        unknown
      >;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          merchantId: body.p_merchant_id,
          generation: 0,
          availabilityGeneration: 0,
          products: [],
          product: null,
          facets: { brands: [], conditions: [], totalMatches: 0 },
        })
      );
    });

    await new Promise<void>((resolve) =>
      mockUnpublishedSupabase.listen(0, '127.0.0.1', resolve)
    );
    let mf: Miniflare | undefined;

    try {
      const addr = mockUnpublishedSupabase.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      mf = new Miniflare({
        modules: [
          {
            type: 'ESModule',
            path: 'worker.mjs',
            contents: await bundlePreviewHarness(port),
          },
        ],
        compatibilityDate: '2026-07-29',
        r2Buckets: ['RELEASE_ASSETS'],
        bindings: {
          SUPABASE_URL: 'https://orbit-test.supabase.co',
          SUPABASE_ANON_KEY: 'anon-public-key',
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit-gadgets',
        },
      });

      await mf.dispatchFetch(
        'https://catalog.baci.internal/__seed_preview_catalog'
      );

      const previewRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished',
        { headers: { 'x-test-preview': '1' } }
      );
      expect(previewRes.status).toBe(200);
      const previewText = await previewRes.text();
      expect(previewText).not.toContain('cost_price');
      const previewJson = JSON.parse(previewText) as {
        products: Array<{ slug: string }>;
      };
      expect(previewJson.products).toHaveLength(1);
      expect(previewJson.products[0]?.slug).toBe('unpublished-orbit');

      // String-coerced outbound parameter (`isPreview: "true"`) also resolves preview mode cleanly
      const strPreviewRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished',
        { headers: { 'x-test-preview': 'str' } }
      );
      expect(
        ((await strPreviewRes.json()) as { products: unknown[] }).products
      ).toHaveLength(1);

      // Same-digest preview catalog refresh in R2 is reflected immediately without stale Cache API HITs
      await mf.dispatchFetch(
        'https://catalog.baci.internal/__seed_preview_catalog?slug=unpublished-orbit-v2'
      );
      const refreshedPreviewRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished',
        { headers: { 'x-test-preview': '1' } }
      );
      const refreshedPreviewJson = (await refreshedPreviewRes.json()) as {
        products: Array<{ slug: string }>;
      };
      expect(refreshedPreviewJson.products[0]?.slug).toBe(
        'unpublished-orbit-v2'
      );

      // Production mode on the exact same cache + query must NOT read the preview cache namespace or R2 preview catalog
      const prodRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished'
      );
      const prodJson = (await prodRes.json()) as { products: unknown[] };
      expect(prodJson.products).toEqual([]);

      // Preview R2 snapshot remains reachable even when live Supabase availability RPC returns HTTP 500
      simulateSupabase500 = true;
      const outagePreviewRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished',
        { headers: { 'x-test-preview': '1' } }
      );
      expect(outagePreviewRes.status).toBe(200);
      expect(outagePreviewRes.headers.get('x-baci-edge-cache')).toBe(
        'PREVIEW-R2'
      );
      const outageProdRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished'
      );
      expect(outageProdRes.status).toBe(502);

      // Missing R2 preview catalog snapshot fails closed (502) in preview mode instead of falling back to live Supabase RPCs
      simulateSupabase500 = false;
      await mf.dispatchFetch(
        'https://catalog.baci.internal/__delete_preview_catalog'
      );
      const missingSnapPreviewRes = await mf.dispatchFetch(
        'https://catalog.baci.internal/v1/search?q=unpublished',
        { headers: { 'x-test-preview': '1' } }
      );
      expect(missingSnapPreviewRes.status).toBe(502);
    } finally {
      if (mf) await mf.dispose();
      await new Promise<void>((resolve) =>
        mockUnpublishedSupabase.close(() => resolve())
      );
    }
  });
});
