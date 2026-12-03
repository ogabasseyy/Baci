import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import {
  assertTrustedBridgeOverlaySource,
  buildBridgeEntryAdapterSource,
  buildDeclaredAssetsMap,
  MAX_BRIDGE_OVERLAY_BYTES,
  remapReservedCatalogAssetId,
} from './bridge-entry-overlay';
import {
  COMPILER_ROOT,
  createClosedStorefrontGraphPlugin,
} from './closed-graph-plugin';
import { compileStorefrontWorker } from './compile-storefront';

async function bundleVirtual(
  virtualFiles: Map<string, string>,
  declaredPackages = new Set(['react']),
  declaredAssetIds = new Set(['hero-banner'])
) {
  return build({
    entryPoints: ['src/App.tsx'],
    absWorkingDir: COMPILER_ROOT,
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    write: false,
    logLevel: 'silent',
    plugins: [
      createClosedStorefrontGraphPlugin({
        virtualFiles,
        declaredPackages,
        declaredAssetIds,
        externalSingletons: new Set(['react']),
      }),
    ],
  });
}

describe('closed-graph-plugin', () => {
  it('resolves virtual relative modules and declared packages while blocking escapes and undeclared imports', async () => {
    const ok = await bundleVirtual(
      new Map([
        [
          'src/App.tsx',
          `import { Label } from './Label'; export default function App() { return <Label />; }`,
        ],
        [
          'src/Label.tsx',
          `export function Label() { return <span>ok</span>; }`,
        ],
      ])
    );
    expect(ok.outputFiles?.[0]?.text).toContain('ok');

    await expect(
      bundleVirtual(
        new Map([
          [
            'src/App.tsx',
            `import x from '../../package.json'; export default () => String(x);`,
          ],
        ])
      )
    ).rejects.toThrow(/escapes virtual source root/);

    await expect(
      bundleVirtual(
        new Map([
          [
            'src/App.tsx',
            `import { z } from 'zod'; export default () => String(z);`,
          ],
        ])
      )
    ).rejects.toThrow(/Undeclared package "zod"/);

    await expect(
      bundleVirtual(
        new Map([
          [
            'src/App.tsx',
            `import { hydrateRoot } from 'react-dom/client'; export default () => String(hydrateRoot);`,
          ],
        ]),
        new Set(['react', 'react-dom'])
      )
    ).rejects.toThrow(/Prohibited merchant subpath specifier/);

    await expect(
      bundleVirtual(
        new Map([
          [
            'src/App.tsx',
            `import { readMeta } from './runtime.d.ts'; export default () => readMeta();`,
          ],
          ['src/runtime.d.ts', `export const readMeta = () => 'meta';`],
        ])
      )
    ).rejects.toThrow(
      /declaration file "src\/runtime\.d\.ts" cannot be imported at runtime/i
    );

    await expect(
      bundleVirtual(
        new Map([
          [
            'src/App.tsx',
            `export default () => <img src="/assets/missing" alt="Missing" />;`,
          ],
        ])
      )
    ).rejects.toThrow(/Undeclared asset URL "\/assets\/missing"/);
  });

  it('validates entryOverlaySource strictly against the canonical bridge adapter template', async () => {
    const sampleRoutes = [
      { path: '/', view: 'home' },
      { path: '/products/:handle', view: 'product' },
      { path: '/pages/warranty.html', view: 'editorial' },
    ];
    const validOverlay = buildBridgeEntryAdapterSource(sampleRoutes);
    expect(() => assertTrustedBridgeOverlaySource(validOverlay)).not.toThrow();

    expect(() =>
      assertTrustedBridgeOverlaySource(
        `${validOverlay}\nconsole.log('injected');`
      )
    ).toThrow(/Untrusted entryOverlaySource/);
    // Pretty-printed multiline route JSON parses past the delimiter slice and is rejected by exact whole-body equivalence
    const prettyPrintedOverlay = validOverlay.replace(
      JSON.stringify(sampleRoutes),
      JSON.stringify(sampleRoutes, null, 2)
    );
    expect(() =>
      assertTrustedBridgeOverlaySource(prettyPrintedOverlay)
    ).toThrow(/Untrusted entryOverlaySource body rejected/);

    const manifest = createOgabasseyStorefrontManifest();
    await expect(
      compileStorefrontWorker(manifest, {
        entryOverlaySource: `import Entry from "./__baci_prebundled_app__.js"; export default Entry;`,
      })
    ).rejects.toThrow(/Untrusted entryOverlaySource/);

    // 128 routes with 240-char paths (max worker-manifest bounds) fit within MAX_BRIDGE_OVERLAY_BYTES and compile cleanly
    const maxRoutes = Array.from({ length: 128 }, (_, i) => {
      const prefix = `/collections/r${String(i).padStart(3, '0')}-`;
      const suffix = '/[handle]';
      const slug = 'a'.repeat(240 - prefix.length - suffix.length);
      return { path: `${prefix}${slug}${suffix}`, view: 'collection' as const };
    });
    const maxOverlay = buildBridgeEntryAdapterSource(maxRoutes);
    expect(Buffer.byteLength(maxOverlay, 'utf8')).toBeGreaterThan(32 * 1024);
    expect(Buffer.byteLength(maxOverlay, 'utf8')).toBeLessThanOrEqual(
      MAX_BRIDGE_OVERLAY_BYTES
    );
    expect(() => assertTrustedBridgeOverlaySource(maxOverlay)).not.toThrow();

    const maxRouteManifest = {
      ...manifest,
      routes: maxRoutes,
    };
    const maxCompiled = await compileStorefrontWorker(maxRouteManifest, {
      entryOverlaySource: maxOverlay,
    });
    expect(maxCompiled.buildDigest).toMatch(/^[a-f0-9]{64}$/);

    // Asset alias validation rejects self-aliases and aliases shadowing declared asset IDs
    const remapped = remapReservedCatalogAssetId(
      'catalog-product-hero',
      new Set()
    );
    expect(
      buildDeclaredAssetsMap(new Set([remapped]), {
        'catalog-product-hero': remapped,
      })
    ).toEqual({
      [remapped]: `/assets/${remapped}`,
      'catalog-product-hero': `/assets/${remapped}`,
    });
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-hero']), {
        'catalog-product-hero': 'catalog-product-hero',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-other']), {
        'catalog-product-hero': 'catalog-product-other',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['merchant-hero']), {
        'catalog-product-hero': 'merchant-hero',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-hero', remapped]), {
        'catalog-product-hero': remapped,
      })
    ).toThrow(/Invalid assetIdAliases entry/);
  });
});
