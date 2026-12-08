import { createServer } from 'node:http';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import { deriveExpectedTenantWorkerScriptName } from './tenant-routing';
import {
  buildWfpE2eWorkerScripts,
  loadWranglerDispatchConfig,
} from './wfp-outbound-e2e.test-support';

const MERCHANT_ORBIT = '11111111-1111-4111-8111-111111111111';
const MERCHANT_NOVA = '44444444-4444-4444-8444-444444444444';
const DIGEST_ORBIT = 'a'.repeat(64);
const DIGEST_NOVA = 'b'.repeat(64);

describe('Workers for Platforms dispatch -> user worker -> outbound multi-tenant isolation (Miniflare workerd)', () => {
  it('isolates concurrent tenant catalog subrequests through workerd outboundService without shared state and verifies wrangler.dispatch.jsonc outbound.parameters', async () => {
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
              custom_domain: null,
              active_domains: [],
              edge_enabled: true,
            },
          ])
        );
        return;
      }
      if (rpc === 'get_edge_storefront_availability') {
        // Interleave Tenant A and Tenant B execution windows to prove zero cross-tenant parameter bleed
        if (body.p_merchant_id === MERCHANT_ORBIT) {
          await new Promise((r) => setTimeout(r, 25));
        }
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
        const isOrbit = body.p_merchant_id === MERCHANT_ORBIT;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            merchantId: body.p_merchant_id,
            generation: 1,
            availabilityGeneration: 1,
            products: [
              {
                id: isOrbit
                  ? '22222222-2222-4222-8222-222222222222'
                  : '55555555-5555-4555-8555-555555555555',
                slug: isOrbit ? 'orbit-pro' : 'nova-max',
                name: isOrbit ? 'Orbit Pro' : 'Nova Max',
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
      const orbitScript = await deriveExpectedTenantWorkerScriptName(
        MERCHANT_ORBIT,
        DIGEST_ORBIT
      );
      const novaScript = await deriveExpectedTenantWorkerScriptName(
        MERCHANT_NOVA,
        DIGEST_NOVA
      );
      const scripts = await buildWfpE2eWorkerScripts(port, allowedParams, {
        [orbitScript]: {
          scriptName: orbitScript,
          merchantId: MERCHANT_ORBIT,
          merchantSlug: 'orbit-gadgets',
          isPreview: false,
          buildDigest: DIGEST_ORBIT,
        },
        [novaScript]: {
          scriptName: novaScript,
          merchantId: MERCHANT_NOVA,
          merchantSlug: 'nova-labs',
          isPreview: false,
          buildDigest: DIGEST_NOVA,
        },
      });

      mf = new Miniflare({
        workers: [
          {
            name: 'baci-storefront-dispatch',
            modules: true,
            script: scripts.dispatchScript,
            compatibilityDate: '2026-07-29',
            r2Buckets: ['RELEASE_ASSETS'],
            serviceBindings: {
              TENANT_ORBIT: 'storefront-prod-orbit',
              TENANT_NOVA: 'storefront-prod-nova',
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
            name: 'storefront-prod-orbit',
            modules: true,
            script: scripts.untrustedTenantUserWorker,
            compatibilityDate: '2026-07-29',
            outboundService: {
              name: 'baci-storefront-outbound',
              props: {
                merchantId: MERCHANT_ORBIT,
                merchantSlug: 'orbit-gadgets',
                isPreview: false,
                buildDigest: DIGEST_ORBIT,
              },
            },
          },
          {
            name: 'storefront-prod-nova',
            modules: true,
            script: scripts.untrustedTenantUserWorker,
            compatibilityDate: '2026-07-29',
            outboundService: {
              name: 'baci-storefront-outbound',
              props: {
                merchantId: MERCHANT_NOVA,
                merchantSlug: 'nova-labs',
                isPreview: false,
                buildDigest: DIGEST_NOVA,
              },
            },
          },
          {
            name: 'baci-storefront-outbound',
            modules: true,
            script: scripts.outboundScript,
            compatibilityDate: '2026-07-29',
            bindings: {
              SUPABASE_URL: 'https://orbit-e2e.supabase.co',
              SUPABASE_ANON_KEY: 'anon-key',
              ALLOW_LOCAL_HARNESS_CTX_PROPS: 'true',
            },
          },
        ],
      });

      await mf.dispatchFetch('https://orbit-gadgets.mybaci.store/__seed_r2', {
        method: 'POST',
        body: JSON.stringify({
          'routing/slugs/orbit-gadgets.json': {
            merchantId: MERCHANT_ORBIT,
            merchantSlug: 'orbit-gadgets',
            scriptName: orbitScript,
            buildDigest: DIGEST_ORBIT,
            claimedRoutes: ['/'],
          },
          'routing/slugs/nova-labs.json': {
            merchantId: MERCHANT_NOVA,
            merchantSlug: 'nova-labs',
            scriptName: novaScript,
            buildDigest: DIGEST_NOVA,
            claimedRoutes: ['/'],
          },
        }),
      });

      const [orbitRes, novaRes] = await Promise.all([
        mf.dispatchFetch('https://orbit-gadgets.mybaci.store/', {
          headers: { cookie: 'sb-secret=strip-orbit' },
        }),
        mf.dispatchFetch('https://nova-labs.mybaci.store/', {
          headers: { cookie: 'sb-secret=strip-nova' },
        }),
      ]);
      expect(orbitRes.status).toBe(200);
      expect(novaRes.status).toBe(200);
      expect(orbitRes.headers.get('cache-control')).toBe('private, no-store');
      expect(novaRes.headers.get('cache-control')).toBe('private, no-store');

      type E2ePayload = {
        envKeys: string[];
        incomingCookie: string | null;
        ssrfStatus: number;
        catalogStatus: number;
        catalogCache: string;
        catalogJson: {
          merchantId: string;
          products: Array<{ slug?: string; cost_price?: unknown }>;
        };
      };
      const orbitPayload = (await orbitRes.json()) as E2ePayload;
      const novaPayload = (await novaRes.json()) as E2ePayload;

      expect(orbitPayload.envKeys).toEqual([]);
      expect(orbitPayload.incomingCookie).toBeNull();
      expect(orbitPayload.ssrfStatus).toBe(403);
      expect(orbitPayload.catalogStatus).toBe(200);
      expect(orbitPayload.catalogJson.merchantId).toBe(MERCHANT_ORBIT);
      expect(orbitPayload.catalogJson.products[0]?.slug).toBe('orbit-pro');
      expect(orbitPayload.catalogJson.products[0]).not.toHaveProperty(
        'cost_price'
      );

      expect(novaPayload.envKeys).toEqual([]);
      expect(novaPayload.incomingCookie).toBeNull();
      expect(novaPayload.ssrfStatus).toBe(403);
      expect(novaPayload.catalogStatus).toBe(200);
      expect(novaPayload.catalogJson.merchantId).toBe(MERCHANT_NOVA);
      expect(novaPayload.catalogJson.products[0]?.slug).toBe('nova-max');
      expect(novaPayload.catalogJson.products[0]).not.toHaveProperty(
        'cost_price'
      );

      const searchRpcs = rpcCalls.filter(
        (c) => c.rpc === 'search_edge_storefront_catalog'
      );
      expect(searchRpcs.map((c) => c.body.p_merchant_id).sort()).toEqual([
        MERCHANT_ORBIT,
        MERCHANT_NOVA,
      ]);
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
