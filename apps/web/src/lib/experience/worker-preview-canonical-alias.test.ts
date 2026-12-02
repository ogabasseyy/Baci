// @vitest-environment node
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { describe, expect, it } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
import {
  consumeWorkerPreviewLaunch,
  createBootstrapEdgeCatalogClient,
} from './worker-preview-launch';

describe('worker-preview categorized canonical PDP aliases', () => {
  it('renders 200 for categorized /<category>/<handle> canonical PDP routes when /products/[handle] is declared and 404 for unknown paths', async () => {
    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        {
          path: 'src/App.tsx',
          content: `import { defineStorefront } from '@baci/experience-sdk';
export default defineStorefront({
  routes: [
    { path: '/', view: 'home' },
    { path: '/products/[handle]', view: 'product' },
  ],
  views: {
    home: () => <main>Home</main>,
    product: ({ productDetail, params, pathname }) => (
      <main data-path={pathname} data-handle={params.handle}>
        <h1>{productDetail?.name}</h1>
      </main>
    ),
    notFound: ({ pathname }) => <main data-not-found={pathname}><h1>404 Not Found</h1></main>,
  },
});`,
        },
      ],
      packages: [
        { name: 'react', versionRef: 'platform-pinned' },
        { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
      ],
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[handle]', view: 'product' },
      ],
      assets: [],
      capabilities: ['catalog.read'],
    };

    const release = verifyCompiledWorkerRelease(
      await compileExperienceWorkerRelease({
        manifest,
        merchantSlug: 'orbit-gadgets',
        mode: 'composable',
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
        previewOrigin: 'http://127.0.0.1:4320',
      })
    );

    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      assets: {},
      capabilities: ['catalog.read'],
      currency: 'NGN',
      route: {
        epoch: 1,
        routeId: 'product',
        canonicalPath: '/phones/orbit-phone',
        params: { handle: 'orbit-phone' },
        publicDataRevision: 'rev-1',
      },
      catalog: {
        revision: 'rev-1',
        products: [
          {
            id: 'prod-phone',
            slug: 'orbit-phone',
            name: 'Orbit Flagship Phone',
            price: 920000,
            currency: 'NGN',
            available: true,
            image: null,
            canonicalPath: '/phones/orbit-phone',
            variants: [],
          },
        ],
      },
    };

    // 1. Direct Worker preview harness serves both /products/orbit-phone and /phones/orbit-phone as 200, and unknown aliases as 404
    const harness = await startWorkerPreviewHarness({
      merchantId: '20000000-0000-4000-8000-000000000001',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: '10000000-0000-4000-8000-000000000001',
      previewToken: 'prv_alias_test_token_123456',
      release,
      anonClient: createBootstrapEdgeCatalogClient(
        '20000000-0000-4000-8000-000000000001',
        bootstrap
      ),
    });
    try {
      const declaredRes = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/products/orbit-phone?preview_token=prv_alias_test_token_123456'
        )
      );
      expect(declaredRes.status).toBe(200);
      expect(await declaredRes.text()).toContain('Orbit Flagship Phone');

      const aliasRes = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/phones/orbit-phone?preview_token=prv_alias_test_token_123456'
        )
      );
      expect(aliasRes.status).toBe(200);
      const aliasHtml = await aliasRes.text();
      expect(aliasHtml).toContain('Orbit Flagship Phone');
      expect(aliasHtml).toContain('data-handle="orbit-phone"');
      expect(aliasHtml).toContain('data-path="/phones/orbit-phone"');

      const missingAlias = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/laptops/orbit-phone?preview_token=prv_alias_test_token_123456'
        )
      );
      expect(missingAlias.status).toBe(404);

      const reservedCompare = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/phones/compare?preview_token=prv_alias_test_token_123456'
        )
      );
      expect(reservedCompare.status).toBe(404);
    } finally {
      await harness.close();
    }

    // 2. consumeWorkerPreviewLaunch renders categorized canonicalPath PDP without false 404
    const vault = createPreviewVault({
      origin: 'http://127.0.0.1:4321',
      now: Date.now,
      isActive: async () => true,
    });
    const jsBytes = Buffer.from(release.clientCode, 'utf8');
    const ref = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId: '20000000-0000-4000-8000-000000000001',
      bindingId: '30000000-0000-4000-8000-000000000001',
      buildDigest: 'd'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: jsBytes,
          digest: digestBytes(jsBytes),
        },
      ],
    });
    const launch = await consumeWorkerPreviewLaunch(
      {
        merchantId: '20000000-0000-4000-8000-000000000001',
        actorUserId: '10000000-0000-4000-8000-000000000001',
        supabase: {
          auth: {
            getUser: async () => ({
              data: { user: { id: '10000000-0000-4000-8000-000000000001' } },
              error: null,
            }),
          },
          rpc: async () => ({ data: true, error: null }),
        } as never,
      },
      {
        buildId: '40000000-0000-4000-8000-000000000001',
        buildDigest: 'd'.repeat(64),
        manifest,
        routeId: 'product',
        ref,
        release,
      },
      vault,
      {
        merchantSlug: 'orbit-gadgets',
        bootstrap: async () => bootstrap,
      }
    );
    const ticket = new URL(launch.src).pathname.split('/')[2] ?? '';
    const html = Buffer.from(
      (await vault.read(ticket, 'index.html')).bytes
    ).toString('utf8');
    expect(html).toContain('Orbit Flagship Phone');
    expect(html).not.toContain('404 Not Found');

    // 3. Preserves SKU/variant metadata from fresh.catalog (and ctx.supabase RPC fallback) when anonClient is omitted
    const skuManifest: ExperienceManifest = {
      ...manifest,
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[sku]', view: 'product' },
      ],
      files: [
        {
          path: 'src/App.tsx',
          content: `export default function SkuApp(props: { view?: string; productDetail?: { name?: string } | null }) {
  return <main>{props.view === 'product' && props.productDetail ? props.productDetail.name : 'SKU-404'}</main>;
}`,
        },
      ],
    };
    const skuRelease = verifyCompiledWorkerRelease(
      await compileExperienceWorkerRelease({
        manifest: skuManifest,
        merchantSlug: 'orbit-gadgets',
        mode: 'full-code',
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
        previewOrigin: 'http://127.0.0.1:4320',
      })
    );
    const skuJsBytes = Buffer.from(skuRelease.clientCode, 'utf8');
    const skuRef = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId: '20000000-0000-4000-8000-000000000001',
      bindingId: '30000000-0000-4000-8000-000000000002',
      buildDigest: 'e'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: skuJsBytes,
          digest: digestBytes(skuJsBytes),
        },
      ],
    });
    const enrichedSkuProduct = {
      ...bootstrap.catalog.products[0],
      sku: 'ORB-SKU-99',
      brand: 'Orbit',
    };
    const skuLaunch = await consumeWorkerPreviewLaunch(
      {
        merchantId: '20000000-0000-4000-8000-000000000001',
        actorUserId: '10000000-0000-4000-8000-000000000001',
        supabase: {
          auth: {
            getUser: async () => ({
              data: { user: { id: '10000000-0000-4000-8000-000000000001' } },
              error: null,
            }),
          },
          rpc: async () => ({ data: true, error: null }),
        } as never,
      },
      {
        buildId: '40000000-0000-4000-8000-000000000002',
        buildDigest: 'e'.repeat(64),
        manifest: skuManifest,
        routeId: 'product',
        ref: skuRef,
        release: skuRelease,
      },
      vault,
      {
        merchantSlug: 'orbit-gadgets',
        bootstrap: async () => ({
          ...bootstrap,
          route: {
            epoch: 1,
            routeId: 'product',
            canonicalPath: '/products/ORB-SKU-99',
            params: { sku: 'ORB-SKU-99' },
            publicDataRevision: 'rev-1',
          },
          catalog: {
            revision: 'rev-1',
            products: [enrichedSkuProduct],
          },
        }),
      }
    );
    const skuTicket = new URL(skuLaunch.src).pathname.split('/')[2] ?? '';
    const skuHtml = Buffer.from(
      (await vault.read(skuTicket, 'index.html')).bytes
    ).toString('utf8');
    expect(skuHtml).toContain('Orbit Flagship Phone');
    expect(skuHtml).not.toContain('SKU-404');
  });
});
