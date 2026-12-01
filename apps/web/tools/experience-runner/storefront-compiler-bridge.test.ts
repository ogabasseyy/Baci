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
        content: `
          import './styles.css';
          import { defineSection, defineStorefront } from '@baci/experience-sdk';

          const OrbitHero = defineSection({
            type: 'orbit-hero',
            render: ({ catalog }) => (
              <section className="p-6 bg-slate-950 text-white orbit-card">
                <h1 className="text-3xl font-bold">Orbit Flagship Store</h1>
                <p>Catalog count: {catalog.products.length}</p>
              </section>
            ),
          });

          export default defineStorefront({
            sections: [OrbitHero],
            routes: [
              { path: '/', view: 'home', sections: [{ type: 'orbit-hero', props: {} }] },
              { path: '/collections/[category]', view: 'collection', sections: [{ type: 'orbit-hero', props: {} }] },
              { path: '/products/[productSlug]', view: 'product', sections: [{ type: 'orbit-hero', props: {} }] },
            ],
          });
        `,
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
            export default function LegacyBridge({ route, catalog }: { route: { routeId: string }; catalog: { products: unknown[] } }) {
              return <main><h1>Legacy:{route.routeId}:{catalog.products.length}</h1></main>;
            }
          `,
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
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
  });
});
