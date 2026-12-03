import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { buildValidSyntheticWorkerRelease } from '../../src/lib/experience/verify-worker-release.test-support';
import { compileExperienceWorkerRelease } from './storefront-compiler-bridge';
import { startWorkerPreviewHarness } from './worker-preview-harness';

const MERCHANT_A_ID = '11111111-1111-4111-8111-111111111111';

const ORBIT_SAMPLE_PRODUCT = {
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
};

function createCatalogAnonMock(): SupabaseClient {
  return {
    rpc: vi.fn(async (fnName: string, args: Record<string, unknown>) => {
      if (fnName === 'search_edge_storefront_catalog') {
        return {
          data: {
            merchantId: MERCHANT_A_ID,
            generation: 1,
            availabilityGeneration: 1,
            title: 'Orbit Catalog',
            categoryExists: true,
            products: [ORBIT_SAMPLE_PRODUCT],
            facets: { brands: [], conditions: [], totalMatches: 1 },
          },
          error: null,
        };
      }
      const found =
        fnName === 'get_edge_storefront_product' &&
        args.p_product_slug === 'orbit-pro-x'
          ? ORBIT_SAMPLE_PRODUCT
          : null;
      return {
        data: {
          merchantId: MERCHANT_A_ID,
          generation: 1,
          availabilityGeneration: 1,
          product: found,
        },
        error: null,
      };
    }),
  } as unknown as SupabaseClient;
}

describe('worker-preview-harness', () => {
  it('renders SSR HTML + True-404, serves declared assets, and rejects cross-tenant or revoked preview access', async () => {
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
            path: 'styles.css',
            content:
              '@import "tailwindcss"; .hero-bg { background-image: url("/assets/hero-banner"); }',
          },
          {
            path: 'app.tsx',
            content: `import './styles.css';
import { defineStorefront } from '@baci/experience-sdk';
export default defineStorefront({
  routes: [{ path: '/', view: 'home' }, { path: '/products/[productSlug]', view: 'product' }],
  views: {
    home: ({ products }) => (<main className="p-6 hero-bg"><h1>Orbit Live Preview</h1><img src="/assets/hero-banner" alt="Hero" /><p>Items: {products.map((p) => p.name).join(', ')}</p></main>),
    product: ({ productDetail }) => <main><h1>{productDetail?.name}</h1></main>,
  },
});`,
          },
        ],
        packages: [
          { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
        ],
        routes: [
          { path: '/', view: 'home' },
          { path: '/products/[productSlug]', view: 'product' },
        ],
        assets: [{ assetId: 'hero-banner', alt: 'Hero Banner' }],
        capabilities: ['catalog.read'],
      },
    });

    let active = true;
    const previewToken = 'preview-secret-merchant-a-token-1234';
    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_A_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-merchant-a',
      previewToken,
      release,
      anonClient: createCatalogAnonMock(),
      declaredAssets: new Map([
        ['hero-banner', { bytes: pngBytes, contentType: 'image/png' }],
      ]),
      isBindingActive: async () => active,
    });

    try {
      expect(
        (
          await harness.fetch(
            new Request('https://orbit-gadgets.mybaci.store/')
          )
        ).status
      ).toBe(404);

      expect(
        (
          await harness.fetch(
            new Request(
              `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`,
              { headers: { 'x-baci-preview-actor': 'owner-merchant-b' } }
            )
          )
        ).status
      ).toBe(403);

      const okHome = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`
        )
      );
      expect(okHome.status).toBe(200);
      const html = await okHome.text();
      expect(html).toContain('Orbit Live Preview');
      expect(html).toContain('Orbit Pro X 256GB');

      // Both /assets/<id> and /published/<slug>/<digest>/assets/<id> resolve tenant-scoped bytes
      for (const assetPath of [
        '/assets/hero-banner',
        `/published/orbit-gadgets/${release.buildDigest}/assets/hero-banner`,
      ]) {
        const assetRes = await harness.fetch(
          new Request(`https://orbit-gadgets.mybaci.store${assetPath}`, {
            headers: { cookie: `baci_worker_preview=${previewToken}` },
          })
        );
        expect(assetRes.status).toBe(200);
        expect(assetRes.headers.get('content-type')).toBe('image/png');
        expect(new Uint8Array(await assetRes.arrayBuffer())).toEqual(pngBytes);
      }

      expect(
        (
          await harness.fetch(
            new Request(
              `https://orbit-gadgets.mybaci.store/nonexistent?preview_token=${previewToken}`
            )
          )
        ).status
      ).toBe(404);

      active = false;
      expect(
        (
          await harness.fetch(
            new Request(
              `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken}`
            )
          )
        ).status
      ).toBe(403);
    } finally {
      await harness.close();
    }
  });

  it('strips preview credentials before Worker fetch, preserves 204 bodyless responses, and coordinates listenLocal/close safely', async () => {
    const base = buildValidSyntheticWorkerRelease('echo');
    // Build a valid content-bound Worker that echoes inbound headers/search or returns 204
    const { createHash } = await import('node:crypto');
    const sha = (parts: string[]) => {
      const h = createHash('sha256');
      for (const p of parts) h.update(p).update('\0');
      return h.digest('hex');
    };
    const clientCode = base.clientCode;
    const clientAssetPath = `/_baci/assets/client.${sha([clientCode]).slice(0, 12)}.js`;
    const workerTemplate = `export default { async fetch(req) { const u = new URL(req.url); if (u.pathname === '/empty') return new Response(null, { status: 204 }); return new Response(JSON.stringify({ url: req.url, headers: Object.fromEntries(req.headers.entries()), assets: "${clientAssetPath}:/_baci/assets/styles.__CSSHASH12_.css" }), { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'merchant_evil=1; Path=/', 'location': 'https://evil.example' } }); } };`;
    const cssCode = '';
    const buildDigest = sha([
      base.sourceDigest,
      workerTemplate,
      clientCode,
      cssCode,
    ]);
    const cssAssetPath = `/_baci/assets/styles.${sha([cssCode]).slice(0, 12)}.css`;
    const workerCode = workerTemplate.replaceAll(
      '/_baci/assets/styles.__CSSHASH12_.css',
      cssAssetPath
    );
    const echoRelease = {
      ...base,
      buildDigest,
      workerCode,
      cssCode,
      assets: { clientAssetPath, cssAssetPath },
      metrics: {
        ...base.metrics,
        workerRawBytes: Buffer.byteLength(workerCode),
        cssRawBytes: 0,
      },
    };

    const previewToken = 'preview-secret-merchant-a-token-5678';
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_A_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-merchant-a',
      previewToken,
      release: echoRelease,
      anonClient: createCatalogAnonMock(),
    });

    try {
      const [u1, u2] = await Promise.all([
        harness.listenLocal(),
        harness.listenLocal(),
      ]);
      expect(u1).toBe(u2);

      const echoRes = await fetch(
        `${u1}/inspect?preview_token=${previewToken}`,
        {
          headers: {
            authorization: `Bearer ${previewToken}`,
            cookie: `baci_worker_preview=${previewToken}; other=secret`,
            'x-baci-preview-actor': 'owner-merchant-a',
            accept: 'application/json',
          },
        }
      );
      expect(echoRes.status).toBe(200);
      expect(echoRes.headers.get('location')).toBeNull();
      expect(echoRes.headers.get('set-cookie') ?? '').not.toContain(
        'merchant_evil'
      );
      expect(echoRes.headers.get('set-cookie') ?? '').toContain(
        'baci_worker_preview='
      );
      const body = (await echoRes.json()) as {
        url: string;
        headers: Record<string, string>;
      };
      expect(body.url).not.toContain(previewToken);
      expect(body.headers.authorization).toBeUndefined();
      expect(body.headers.cookie).toBeUndefined();
      expect(body.headers['x-baci-preview-actor']).toBeUndefined();
      expect(body.headers.accept).toBe('application/json');

      const noContent = await fetch(`${u1}/empty`, {
        headers: { authorization: `Bearer ${previewToken}` },
      });
      expect(noContent.status).toBe(204);
      expect(await noContent.text()).toBe('');
    } finally {
      await harness.close();
    }

    await expect(harness.listenLocal()).rejects.toThrow(/closed/);

    const raceHarness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_A_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-merchant-a',
      previewToken,
      release: echoRelease,
      anonClient: createCatalogAnonMock(),
    });
    const pendingBind = raceHarness.listenLocal();
    await raceHarness.close();
    await expect(pendingBind).rejects.toThrow(/closed/);
  });
});
