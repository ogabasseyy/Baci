import type { ExperienceManifest } from '@baci/shared/experience';
import { describe, expect, it } from 'vitest';
import {
  compileExperienceWorkerRelease,
  isDisallowedExperienceImport,
  toWorkerStorefrontManifest,
  verifyAndCompileExperienceCssAndAssets,
} from './storefront-compiler-bridge';

function createOrbitExperienceManifest(
  extraCss = '@import "tailwindcss";\n.orbit-card { border-radius: 1rem; }'
): ExperienceManifest {
  return {
    format: 'baci.experience/v2',
    runtime: 'react-browser-sandbox/v1',
    sdkVersion: 'commerce-bridge/v1',
    entry: 'src/App.tsx',
    files: [
      { path: 'src/styles.css', content: extraCss },
      {
        path: 'src/App.tsx',
        content: `import './styles.css';
import { defineSection, defineStorefront } from '@baci/experience-sdk';
const OrbitHero = defineSection({ type: 'orbit-hero', render: ({ catalog }) => <section className="p-6 bg-slate-950 text-white orbit-card"><h1 className="text-3xl font-bold">Orbit Flagship Store</h1><p>Catalog count: {catalog.products.length}</p></section> });
export default defineStorefront({
  sections: [OrbitHero],
  routes: [{ path: '/', view: 'home', sections: [{ type: 'orbit-hero', props: {} }] }, { path: '/collections/[category]', view: 'collection', sections: [{ type: 'orbit-hero', props: {} }] }, { path: '/products/[productSlug]', view: 'product', sections: [{ type: 'orbit-hero', props: {} }] }],
});`,
      },
    ],
    packages: [
      { name: 'react', versionRef: 'platform-pinned' },
      { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
    ],
    routes: [
      { path: '/', view: 'home' },
      { path: '/collections/[category]', view: 'collection' },
      { path: '/products/[productSlug]', view: 'product' },
    ],
    assets: [],
    capabilities: [
      'catalog.read',
      'cart.mutate',
      'checkout.prepare',
      'navigation',
    ],
  };
}

describe('storefront-compiler-bridge', () => {
  it('compiles an ExperienceManifest (baci.experience/v2) into a zero-binding Worker release with Tailwind v4 CSS', async () => {
    const manifest = createOrbitExperienceManifest();
    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    expect(release.bindings).toEqual([]);
    expect(release.buildDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(release.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(release.cssCode).toContain('.p-6');
    expect(release.cssCode).toContain('.orbit-card');
    expect(release.workerCode).toContain('Orbit Flagship Store');
    expect(release.clientCode).toContain('Orbit Flagship Store');
  });

  it('normalizes composable dynamic routes and blocks undeclared JSX/CSS asset escapes', async () => {
    const manifest = createOrbitExperienceManifest();
    const composable = toWorkerStorefrontManifest({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'composable',
    });
    expect(composable.routes).toEqual([
      { path: '/', view: 'home' },
      { path: '/collections/[handle]', view: 'collection' },
      { path: '/products/[handle]', view: 'product' },
    ]);

    const verified = await verifyAndCompileExperienceCssAndAssets(manifest);
    expect(verified.tailwindCss).toContain('.p-6');

    const badAsset = createOrbitExperienceManifest();
    badAsset.files[1] = {
      path: 'src/App.tsx',
      content:
        'export default function Bad(){ return <img src="/assets/undeclared-hero" alt="Bad" />; }',
    };
    await expect(
      verifyAndCompileExperienceCssAndAssets(badAsset)
    ).rejects.toThrow(/Undeclared asset URL/);

    expect(isDisallowedExperienceImport('node:fs', true)).toBe(true);
    expect(isDisallowedExperienceImport('react-dom/client', true)).toBe(true);
    expect(isDisallowedExperienceImport('react-dom/client', false)).toBe(false);
    expect(isDisallowedExperienceImport('@baci/experience-sdk', true)).toBe(
      false
    );
  });

  it('rejects disallowed packages, allows unused ambient .d.ts files, and adapts { route, catalog } entries', async () => {
    const disallowedPkg = createOrbitExperienceManifest();
    disallowedPkg.packages.push({
      name: 'lodash' as never,
      versionRef: 'platform-pinned',
    });
    expect(() =>
      toWorkerStorefrontManifest({
        manifest: disallowedPkg,
        merchantSlug: 'orbit-gadgets',
      })
    ).toThrow(/Unsupported package: lodash/);

    const legacyBridgeManifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        { path: 'types/ambient.d.ts', content: 'declare const AMBIENT: true;' },
        {
          path: 'src/App.tsx',
          content: `
            import { useEffect } from 'react';
            export default function LegacyBridge({ route, catalog }: { route: { routeId: string; params: Record<string, string> }; catalog: { products: Array<{ name?: string }> } }) {
              useEffect(() => { ((globalThis as Record<string, unknown>).__onLegacyHydrated as (() => void) | undefined)?.(); }, []);
              return <main><h1>Legacy:{route.routeId}:{route.params.productSlug ?? 'missing'}:{catalog.products[0]?.name ?? 'none'}:{catalog.products.length}</h1></main>;
            }
          `,
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[productSlug]', view: 'product' },
      ],
      assets: [],
      capabilities: ['catalog.read'],
    };

    await expect(
      verifyAndCompileExperienceCssAndAssets(legacyBridgeManifest)
    ).resolves.toBeDefined();

    const release = await compileExperienceWorkerRelease({
      manifest: legacyBridgeManifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    expect(release.workerCode).toContain('Legacy:');

    const { startWorkerPreviewHarness } = await import(
      './worker-preview-harness'
    );
    const harness = await startWorkerPreviewHarness({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-a',
      previewToken: 'prv_legacy_bridge_pdp_123456',
      release,
      anonClient: {
        rpc: async () => ({
          data: {
            merchantId: '11111111-1111-4111-8111-111111111111',
            generation: 1,
            availabilityGeneration: 1,
            product: {
              id: 'p-1',
              slug: 'orbit-pro',
              name: 'Orbit Pro PDP',
              price: 1000,
              priceNgn: 1000,
              currency: 'NGN',
              inStock: true,
              available: true,
              variants: [],
            },
          },
          error: null,
        }),
      } as never,
    });
    try {
      const pdpRes = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/products/orbit-pro?preview_token=prv_legacy_bridge_pdp_123456'
        )
      );
      expect(pdpRes.status).toBe(200);
      const pdpHtml = await pdpRes.text();
      expect(pdpHtml.replaceAll('<!-- -->', '')).toContain(
        'Legacy:product:orbit-pro:Orbit Pro PDP:1'
      );
      const { JSDOM } = await import('jsdom');
      const dom = new JSDOM(pdpHtml, {
        url: 'https://orbit-gadgets.mybaci.store/products/orbit-pro',
        runScripts: 'outside-only',
      });
      Object.defineProperty(dom.window, 'navigation', {
        configurable: true,
        value: {
          currentEntry: {
            url: 'https://orbit-gadgets.mybaci.store/products/orbit-pro',
          },
          addEventListener: () => undefined,
        },
      });
      const consoleErrors: unknown[][] = [];
      dom.window.console.error = (...args: unknown[]) => {
        consoleErrors.push(args);
      };
      const hydrated = Promise.withResolvers<void>();
      (dom.window as Record<string, unknown>).__onLegacyHydrated = () =>
        hydrated.resolve();
      dom.window.eval(release.clientCode);
      await hydrated.promise;
      expect(consoleErrors).toEqual([]);
      expect(dom.window.document.body.textContent).toContain(
        'Legacy:product:orbit-pro:Orbit Pro PDP:1'
      );
      dom.window.close();
    } finally {
      await harness.close();
    }
  });

  it('accepts the full 128-file and >1 MiB experience manifest budgets without counting platform bridge code', async () => {
    const helperFiles = Array.from({ length: 127 }, (_, idx) => ({
      path: `src/mod-${idx}.ts`,
      content: `export const V_${idx} = ${idx};`,
    }));
    const imports = helperFiles
      .map((_, idx) => `import { V_${idx} } from './mod-${idx}';`)
      .join('\n');
    const sumExpr = helperFiles.map((_, idx) => `V_${idx}`).join(' + ');
    const maxFilesManifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        ...helperFiles,
        {
          path: 'src/App.tsx',
          content: `${imports}\nexport default function MaxFilesApp(){ return <main>Total:{${sumExpr}}</main>; }`,
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: [],
    };
    expect(maxFilesManifest.files).toHaveLength(128);
    const maxFilesRelease = await compileExperienceWorkerRelease({
      manifest: maxFilesManifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    expect(maxFilesRelease.buildDigest).toMatch(/^[a-f0-9]{64}$/);

    const padChunk = `// ${'x'.repeat(300 * 1024)}`;
    const nearLimitApp =
      'export default function LargeSource(){ return <main>Over 1MiB</main>; }\n';
    const nearBudgetManifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        { path: 'src/pad-1.ts', content: padChunk },
        { path: 'src/pad-2.ts', content: padChunk },
        { path: 'src/pad-3.ts', content: padChunk },
        { path: 'src/pad-4.ts', content: padChunk },
        { path: 'src/pad-5.ts', content: padChunk },
        { path: 'src/App.tsx', content: nearLimitApp },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: [],
    };
    const nearBudgetRelease = await compileExperienceWorkerRelease({
      manifest: nearBudgetManifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    expect(nearBudgetRelease.buildDigest).toMatch(/^[a-f0-9]{64}$/);
  });
});
