// @vitest-environment node
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
import { consumeWorkerPreviewLaunch } from './worker-preview-launch';

describe('worker-preview-state client catalog & navigation after SSR harness closes', () => {
  it('strips mybaci.store workerOrigin and serves client catalog API + route navigation without network fetch', async () => {
    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        {
          path: 'src/App.tsx',
          content: `import { useCommerce } from '@baci/experience-sdk';
interface PreviewAppProps {
  route?: { routeId?: string };
  view?: string;
  catalog?: { products?: Array<{ slug: string }> };
  products?: Array<{ slug: string }>;
}
export default function PreviewNavApp(props: PreviewAppProps) {
  const commerce = useCommerce();
  (globalThis as Record<string, unknown>).__previewCommerce = commerce;
  const routeId = props.route?.routeId ?? props.view ?? 'unknown';
  const items = props.catalog?.products ?? props.products ?? [];
  return (
    <main data-route={routeId}>
      <h1>{routeId}:{items.map((p) => p.slug).join(',')}</h1>
    </main>
  );
}`,
        },
      ],
      packages: [
        { name: 'react', versionRef: 'platform-pinned' },
        { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
      ],
      routes: [
        { path: '/', view: 'home' },
        { path: '/collections/[handle]', view: 'collection' },
        { path: '/products/[handle]', view: 'product' },
      ],
      assets: [],
      capabilities: ['catalog.read', 'navigation'],
    };

    const rawRelease = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      previewOrigin: 'http://127.0.0.1:4320',
    });
    const release = verifyCompiledWorkerRelease(rawRelease);

    const vault = createPreviewVault({
      origin: 'http://127.0.0.1:4321',
      now: Date.now,
      isActive: async () => true,
    });
    const jsBytes = Buffer.from(release.clientCode, 'utf8');
    const cssBytes = Buffer.from(release.cssCode, 'utf8');
    const ref = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId: '20000000-0000-4000-8000-000000000001',
      bindingId: '30000000-0000-4000-8000-000000000001',
      buildDigest: 'a'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: jsBytes,
          digest: digestBytes(jsBytes),
        },
        {
          path: 'app.css',
          mime: 'text/css',
          bytes: cssBytes,
          digest: digestBytes(cssBytes),
        },
      ],
    });

    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      assets: {},
      capabilities: ['catalog.read', 'navigation'],
      currency: 'NGN',
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: 'rev-preview-1',
      },
      catalog: {
        revision: 'rev-preview-1',
        products: [
          {
            id: 'prod-phone',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            price: 850000,
            currency: 'NGN',
            available: true,
            image: null,
            canonicalPath: '/products/orbit-phone',
            variants: [
              {
                id: 'var-phone',
                label: '128GB',
                price: 850000,
                available: true,
              },
            ],
          },
          {
            id: 'prod-audio',
            slug: 'orbit-earbuds',
            name: 'Orbit Earbuds',
            price: 95000,
            currency: 'NGN',
            available: true,
            image: null,
            canonicalPath: '/products/orbit-earbuds',
            variants: [],
          },
        ],
      },
    };

    const rpcProducts = bootstrap.catalog.products.map((p, idx) => ({
      ...p,
      brand: idx === 0 ? 'Orbit' : 'OrbitAudio',
      condition: 'New',
      categorySlug: idx === 0 ? 'phones' : 'audio',
      priceNgn: p.price,
      inStock: true,
    }));
    const anonClient = {
      rpc: vi.fn(async (fn: string) => ({
        data:
          fn === 'search_edge_storefront_catalog'
            ? {
                merchantId: '20000000-0000-4000-8000-000000000001',
                generation: 5,
                availabilityGeneration: 2,
                categoryExists: true,
                products: rpcProducts,
                facets: { brands: [], conditions: [], totalMatches: 2 },
              }
            : null,
        error: null,
      })),
    } as never;

    const ctx = {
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
    };

    const launch = await consumeWorkerPreviewLaunch(
      ctx,
      {
        buildId: '40000000-0000-4000-8000-000000000001',
        buildDigest: 'a'.repeat(64),
        manifest,
        routeId: '/',
        ref,
        release,
      },
      vault,
      {
        merchantSlug: 'orbit-gadgets',
        anonClient,
        bootstrap: async () => bootstrap,
      }
    );

    const ticket = new URL(launch.src).pathname.split('/')[2] ?? '';
    const html = Buffer.from(
      (await vault.read(ticket, 'index.html')).bytes
    ).toString('utf8');
    expect(html).not.toContain(
      '"workerOrigin":"https://orbit-gadgets.mybaci.store"'
    );
    expect(html).toContain('"workerOrigin":null');

    // Hydrate in JSDOM with fetch poisoned so any live-origin leak immediately fails
    const dom = new JSDOM(html, {
      url: launch.src,
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      beforeParse(win) {
        Object.assign(win, {
          fetch: () => {
            throw new Error('Unexpected network fetch inside private preview');
          },
          navigation: {
            currentEntry: { url: launch.src },
            addEventListener: () => undefined,
          },
        });
      },
    });
    dom.window.eval(release.clientCode);
    await new Promise((r) => setTimeout(r, 40));

    const commerce = (
      dom.window as unknown as {
        __previewCommerce?: {
          catalog: {
            collection: (h: string) => Promise<{
              status: string;
              value?: { products: Array<{ slug: string }> };
            }>;
            product: (h: string) => Promise<{
              status: string;
              value?: { slug?: string; product?: { slug: string } };
            }>;
            variants: (
              id: string
            ) => Promise<{ status: string; value?: unknown[] }>;
          };
          navigation: {
            go: (p: string) => Promise<{ status: string }>;
          };
        };
      }
    ).__previewCommerce;
    if (!commerce) throw new Error('Expected commerce client');

    const audioCollection = await commerce.catalog.collection('audio');
    expect(audioCollection.status).toBe('ok');
    expect(audioCollection.value?.products.map((p) => p.slug)).toEqual([
      'orbit-earbuds',
    ]);

    const phoneLookup = await commerce.catalog.product('orbit-phone');
    expect(phoneLookup.status).toBe('ok');

    const variantsLookup = await commerce.catalog.variants('prod-phone');
    expect(variantsLookup.status).toBe('ok');
    expect(variantsLookup.value).toHaveLength(1);

    const navRes = await commerce.navigation.go('/collections/audio');
    expect(navRes.status).toBe('ok');
    await new Promise((r) => setTimeout(r, 30));
    expect(dom.window.document.body.textContent).toContain(
      'collection:orbit-earbuds'
    );

    dom.window.close();
  });
});
