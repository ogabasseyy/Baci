// @vitest-environment node
import type {
  ExperienceCommerce,
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
import {
  consumeWorkerPreviewLaunch,
  rewriteWorkerPreviewAssetUrls,
} from './worker-preview-launch';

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
          content: `import { useAssetUrl, useCommerce } from '@baci/experience-sdk';
interface PreviewAppProps { route?: { routeId?: string }; view?: string; catalog?: { products?: Array<{ slug: string }> }; products?: Array<{ slug: string }>; productDetail?: { slug?: string } | null; }
export default function PreviewNavApp(props: PreviewAppProps) {
  const commerce = useCommerce();
  const brandUrl = useAssetUrl('brand-mark');
  (globalThis as Record<string, unknown>).__previewCommerce = commerce;
  const routeId = props.route?.routeId ?? props.view ?? 'unknown';
  const items = props.catalog?.products ?? props.products ?? [];
  const detailSlug = props.productDetail?.slug ?? '';
  return (<main data-route={routeId}><a id="pdp-link" href="/products/orbit-phone">View Phone</a>{routeId === 'collection' ? <img data-brand={brandUrl} alt="Brand" /> : null}<h1>{routeId}:{detailSlug || items.map((p) => p.slug).join(',')}</h1></main>);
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
      assets: [{ assetId: 'brand-mark', alt: 'Brand Mark' }],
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
    const mkFile = (path: string, mime: string, code: string) => {
      const bytes = Buffer.from(code, 'utf8');
      return { path, mime, bytes, digest: digestBytes(bytes) };
    };
    const ownerId = '10000000-0000-4000-8000-000000000001';
    const merchantId = '20000000-0000-4000-8000-000000000001';
    const ref = vault.create({
      ownerId,
      merchantId,
      bindingId: '30000000-0000-4000-8000-000000000001',
      buildDigest: 'a'.repeat(64),
      files: [
        mkFile('app.js', 'text/javascript', release.clientCode),
        mkFile('app.css', 'text/css', release.cssCode),
        mkFile('assets/brand-mark', 'image/svg+xml', '<svg/>'),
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
        ],
      },
    };

    const mkRpcRow = (id: string, slug: string, name: string, cat: string) => ({
      id,
      slug,
      name,
      brand: cat === 'audio' ? 'OrbitAudio' : 'Orbit',
      condition: 'New',
      categorySlug: cat,
      price: 95000,
      priceNgn: 95000,
      currency: 'NGN',
      available: true,
      inStock: true,
      variants: [],
    });
    const page1Products = [
      {
        ...bootstrap.catalog.products[0],
        brand: 'Orbit',
        condition: 'New',
        categorySlug: 'phones',
        priceNgn: 850000,
        inStock: true,
      },
      ...Array.from({ length: 47 }, (_, i) =>
        mkRpcRow(`prod-pad-${i}`, `orbit-pad-${i}`, `Pad ${i}`, 'phones')
      ),
    ];
    const page2Products = [
      mkRpcRow('prod-audio', 'orbit-earbuds', 'Orbit Earbuds', 'audio'),
    ];
    const anonClient = {
      rpc: vi.fn(async (fn: string, args?: { p_page?: number }) => ({
        data:
          fn === 'search_edge_storefront_catalog'
            ? {
                merchantId: '20000000-0000-4000-8000-000000000001',
                generation: 5,
                availabilityGeneration: 2,
                categoryExists: true,
                products: args?.p_page === 2 ? page2Products : page1Products,
                facets: { brands: [], conditions: [], totalMatches: 49 },
              }
            : null,
        error: null,
      })),
    } as never;

    const ctx = {
      merchantId,
      actorUserId: ownerId,
      supabase: {
        auth: {
          getUser: async () => ({
            data: { user: { id: ownerId } },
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
    const waitFor = async <T>(
      probe: () => T | null | undefined
    ): Promise<T> => {
      for (let i = 0; i < 60; i++) {
        const val = probe();
        if (val) return val;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('Timed out waiting for preview state');
    };

    const commerce = await waitFor(
      () =>
        (dom.window as unknown as { __previewCommerce?: ExperienceCommerce })
          .__previewCommerce
    );

    const audioCollection = await commerce.catalog.collection('audio');
    expect(audioCollection.status).toBe('ok');
    if (audioCollection.status === 'ok') {
      expect(audioCollection.value.products.map((p) => p.slug)).toEqual([
        'orbit-earbuds',
      ]);
    }

    const phoneLookup = await commerce.catalog.product('orbit-phone');
    expect(phoneLookup).toMatchObject({
      status: 'ok',
      value: { id: 'prod-phone', slug: 'orbit-phone', price: 850000 },
    });

    const variantsLookup = await commerce.catalog.variants('prod-phone');
    expect(variantsLookup.status).toBe('ok');
    if (variantsLookup.status === 'ok') {
      expect(variantsLookup.value).toHaveLength(1);
    }

    const navRes = await commerce.navigation.go('/collections/audio');
    expect(navRes.status).toBe('ok');
    await waitFor(() =>
      dom.window.document.body.textContent?.includes('collection:orbit-earbuds')
        ? true
        : null
    );
    expect(
      dom.window.document.querySelector('img')?.getAttribute('data-brand')
    ).toMatch(
      /^http:\/\/127\.0\.0\.1:4321\/resource\/[a-f0-9]{64}\/assets\/brand-mark$/
    );

    // Standalone anchor click routes through offline preview navigation instead of document location.assign
    const pdpLink = dom.window.document.getElementById('pdp-link');
    pdpLink?.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })
    );
    await waitFor(() =>
      dom.window.document.body.textContent?.includes('product:orbit-phone')
        ? true
        : null
    );
    expect(dom.window.location.href).toBe(launch.src);

    expect(
      rewriteWorkerPreviewAssetUrls(
        '<img src="https://cdn.example/assets/hero"><img src="/assets/hero">',
        'orbit-gadgets',
        release.buildDigest,
        { hero: 'http://127.0.0.1:4321/resource/abc/assets/hero' }
      )
    ).toBe(
      '<img src="https://cdn.example/assets/hero"><img src="http://127.0.0.1:4321/resource/abc/assets/hero">'
    );

    dom.window.close();
  });
});
