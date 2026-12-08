import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import { buildWfpE2eWorkerScripts } from './wfp-outbound-e2e.test-support';

const here = dirname(fileURLToPath(import.meta.url));
const TEST_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const TEST_DIGEST = 'a'.repeat(64);

interface WranglerDispatchConfig {
  dispatch_namespaces: Array<{
    binding: string;
    namespace: string;
    outbound: {
      service: string;
      parameters: string[];
    };
  }>;
}

function loadWranglerDispatchConfig(): WranglerDispatchConfig {
  const raw = readFileSync(
    join(here, '../../wrangler.dispatch.jsonc'),
    'utf8'
  ).replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(raw) as WranglerDispatchConfig;
}

describe('Workers for Platforms dispatch -> user worker -> outbound e2e (Miniflare workerd)', () => {
  it('routes isolated zero-binding tenant global fetch() through workerd outboundService into baci-storefront-outbound using wrangler.dispatch.jsonc outbound.parameters', async () => {
    const wranglerCfg = loadWranglerDispatchConfig();
    expect(wranglerCfg.dispatch_namespaces).toEqual([
      {
        binding: 'STOREFRONT_PROD',
        namespace: 'baci-storefront-prod',
        outbound: {
          service: 'baci-storefront-outbound',
          parameters: [
            'merchantId',
            'merchantSlug',
            'isPreview',
            'buildDigest',
          ],
        },
      },
      {
        binding: 'STOREFRONT_PREVIEW',
        namespace: 'baci-storefront-preview',
        outbound: {
          service: 'baci-storefront-outbound',
          parameters: [
            'merchantId',
            'merchantSlug',
            'isPreview',
            'buildDigest',
          ],
        },
      },
    ]);
    const allowedParams =
      wranglerCfg.dispatch_namespaces[0]?.outbound.parameters ?? [];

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
      if (rpc === 'resolve_storefront_edge_routing') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              custom_domain: 'orbit.example',
              active_domains: ['orbit.example'],
              edge_enabled: true,
            },
          ])
        );
        return;
      }
      if (rpc === 'get_edge_storefront_availability') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            merchantId: body.p_merchant_id,
            generation: 1,
            availabilityGeneration: 1,
            products: [],
          })
        );
        return;
      }
      if (rpc === 'search_edge_storefront_catalog') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            merchantId: body.p_merchant_id,
            generation: 1,
            availabilityGeneration: 1,
            products: [
              {
                id: '22222222-2222-4222-8222-222222222222',
                slug: 'orbit-pro',
                name: 'Orbit Pro',
                priceNgn: 900_000,
                cost_price: 550_000,
                inStock: true,
                available: true,
              },
            ],
            facets: { brands: [], conditions: [], totalMatches: 1 },
          })
        );
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `unexpected rpc: ${rpc}` }));
    });

    await new Promise<void>((resolve) =>
      mockSupabase.listen(0, '127.0.0.1', resolve)
    );
    let mf: Miniflare | undefined;

    try {
      const addr = mockSupabase.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const scripts = await buildWfpE2eWorkerScripts(port, allowedParams);

      mf = new Miniflare({
        workers: [
          {
            name: 'baci-storefront-dispatch',
            modules: true,
            script: scripts.dispatchScript,
            compatibilityDate: '2026-07-29',
            r2Buckets: ['RELEASE_ASSETS'],
            serviceBindings: {
              WFP_RUNTIME: 'wfp-runtime',
              DIRECT_TENANT: 'storefront-prod-orbit-direct',
            },
            bindings: {
              BACI_ORIGIN_URL: 'https://usebaci.com',
              BACI_PLATFORM_ROOT_DOMAIN: 'usebaci.com',
              BACI_ISOLATED_STORE_DOMAIN: 'mybaci.store',
              BACI_PREVIEW_DOMAIN: 'baci-preview.com',
              SUPABASE_URL: 'https://orbit-e2e.supabase.co',
              SUPABASE_ANON_KEY: 'anon-key',
              EDGE_ORIGIN_PROXY_SECRET: 'proxy-secret',
            },
          },
          {
            name: 'wfp-runtime',
            modules: true,
            script: scripts.wfpRuntimeScript,
            compatibilityDate: '2026-07-29',
            serviceBindings: {
              TENANT_WORKER: 'storefront-prod-orbit',
              OUTBOUND_WORKER: 'baci-storefront-outbound',
            },
          },
          {
            name: 'storefront-prod-orbit',
            modules: true,
            script: scripts.untrustedTenantUserWorker,
            compatibilityDate: '2026-07-29',
            outboundService: 'wfp-runtime',
          },
          {
            name: 'baci-storefront-outbound',
            modules: true,
            script: scripts.outboundWfpEnvScript,
            compatibilityDate: '2026-07-29',
            bindings: {
              SUPABASE_URL: 'https://orbit-e2e.supabase.co',
              SUPABASE_ANON_KEY: 'anon-key',
            },
          },
          {
            name: 'storefront-prod-orbit-direct',
            modules: true,
            script: scripts.untrustedTenantUserWorker,
            compatibilityDate: '2026-07-29',
            outboundService: {
              name: 'baci-storefront-outbound-direct',
              props: {
                merchantId: TEST_MERCHANT_ID,
                merchantSlug: 'orbit-gadgets',
                isPreview: false,
                buildDigest: TEST_DIGEST,
              },
            },
          },
          {
            name: 'baci-storefront-outbound-direct',
            modules: true,
            script: scripts.outboundDirectPropsScript,
            compatibilityDate: '2026-07-29',
            bindings: {
              SUPABASE_URL: 'https://orbit-e2e.supabase.co',
              SUPABASE_ANON_KEY: 'anon-key',
            },
          },
        ],
      });

      await mf.dispatchFetch('https://orbit-gadgets.mybaci.store/__seed_r2', {
        method: 'POST',
        body: JSON.stringify({
          merchantId: TEST_MERCHANT_ID,
          merchantSlug: 'orbit-gadgets',
          scriptName: 'storefront-prod-orbit',
          buildDigest: TEST_DIGEST,
          claimedRoutes: ['/'],
        }),
      });

      const e2eRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/',
        { headers: { cookie: 'sb-secret=should-strip' } }
      );
      expect(e2eRes.status).toBe(200);
      expect(e2eRes.headers.get('cache-control')).toBe('private, no-store');
      const payload = (await e2eRes.json()) as {
        envKeys: string[];
        incomingCookie: string | null;
        ssrfStatus: number;
        catalogStatus: number;
        catalogCache: string;
        catalogJson: {
          merchantId: string;
          products: Record<string, unknown>[];
        };
      };
      expect(payload.envKeys).toEqual([]);
      expect(payload.incomingCookie).toBeNull();
      expect(payload.ssrfStatus).toBe(403);
      expect(payload.catalogStatus).toBe(200);
      expect(payload.catalogCache).toBe('MISS');
      expect(payload.catalogJson.merchantId).toBe(TEST_MERCHANT_ID);
      expect(payload.catalogJson.products[0]).not.toHaveProperty('cost_price');

      const directRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/__direct_props'
      );
      expect(directRes.status).toBe(200);
      const directPayload = (await directRes.json()) as {
        envKeys: string[];
        ssrfStatus: number;
        catalogStatus: number;
        catalogJson: { merchantId: string };
      };
      expect(directPayload.envKeys).toEqual([]);
      expect(directPayload.ssrfStatus).toBe(403);
      expect(directPayload.catalogStatus).toBe(200);
      expect(directPayload.catalogJson.merchantId).toBe(TEST_MERCHANT_ID);

      expect(
        rpcCalls.some((c) => c.rpc === 'search_edge_storefront_catalog')
      ).toBe(true);
      const catalogRpcs = rpcCalls.filter(
        (c) => c.rpc !== 'resolve_storefront_edge_routing'
      );
      expect(
        catalogRpcs.every((c) => c.body.p_merchant_id === TEST_MERCHANT_ID)
      ).toBe(true);
    } finally {
      try {
        if (mf) await mf.dispose();
      } finally {
        await new Promise<void>((resolve) =>
          mockSupabase.close(() => resolve())
        );
      }
    }
  });
});
