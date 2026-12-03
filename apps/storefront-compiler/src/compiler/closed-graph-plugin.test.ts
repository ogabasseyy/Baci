import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
  resolveCompilerPackageRoot,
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

  it('accepts only realpath-pinned sandbox roots with verified experience-sdk exports and rejects unpinned @baci/web ancestors', () => {
    const sandboxRoot = mkdtempSync(path.join(tmpdir(), 'baci-runsc-root-'));
    const emptyRoot = mkdtempSync(path.join(tmpdir(), 'baci-empty-root-'));
    try {
      const nestedWorkerDir = path.join(sandboxRoot, 'workers');
      const sdkDir = path.join(
        sandboxRoot,
        'node_modules',
        '@baci',
        'experience-sdk'
      );
      mkdirSync(path.join(sdkDir, 'src'), { recursive: true });
      mkdirSync(nestedWorkerDir, { recursive: true });
      writeFileSync(
        path.join(sandboxRoot, 'package.json'),
        JSON.stringify({ name: '@baci/web' })
      );
      writeFileSync(
        path.join(sdkDir, 'package.json'),
        JSON.stringify({
          name: '@baci/experience-sdk',
          type: 'module',
          exports: { '.': './src/index.ts' },
        })
      );
      // Missing SDK entrypoint file fails closed even when sandboxRoot is explicitly pinned
      expect(() =>
        resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);

      // Comment/string-only token presence without real ESM exports fails closed
      writeFileSync(
        path.join(sdkDir, 'src/index.ts'),
        '// export function CommerceProvider() {}\nconst planted = "export { createCommerceClient }";\nexport const dummy = planted;\n'
      );
      expect(() =>
        resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);

      writeFileSync(
        path.join(sdkDir, 'src/sub.ts'),
        'export function createCommerceClient() { return {}; }\n'
      );
      writeFileSync(
        path.join(sdkDir, 'src/index.ts'),
        'export function CommerceProvider() { return null; }\nexport { createCommerceClient } from "./sub.ts";\n'
      );
      // Missing bridge route-matcher exports fails closed even when pinned
      expect(() =>
        resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);

      writeFileSync(
        path.join(sdkDir, 'src/index.ts'),
        'export function CommerceProvider() { return null; }\nexport function matchStorefrontRoute() { return null; }\nexport function matchCategorizedStorefrontProductAlias() { return null; }\nexport { createCommerceClient } from "./sub.ts";\n'
      );
      // Default allowlist pins ['/opt/experience'] only, so an unpinned @baci/web ancestor is rejected
      expect(() => resolveCompilerPackageRoot(nestedWorkerDir)).toThrow(
        /Unable to locate @baci\/storefront-compiler/
      );
      // Explicitly realpath-pinned sandbox root with verified SDK succeeds (and hits memoized cache on repeat calls)
      expect(resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])).toBe(
        realpathSync(sandboxRoot)
      );
      expect(resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])).toBe(
        realpathSync(sandboxRoot)
      );
      // Mutating a transitive SDK module invalidates the memoized entry and fails closed
      writeFileSync(
        path.join(sdkDir, 'src/sub.ts'),
        'export const unrelated = 1;\n'
      );
      expect(() =>
        resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);
      // Repeated invalid calls hit the digest-keyed negative cache; restoring valid export invalidates on hash change
      expect(() =>
        resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);
      writeFileSync(
        path.join(sdkDir, 'src/sub.ts'),
        'export function createCommerceClient() { return {}; }\n'
      );
      expect(resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])).toBe(
        realpathSync(sandboxRoot)
      );
      expect(() =>
        resolveCompilerPackageRoot(emptyRoot, [sandboxRoot])
      ).toThrow(/Unable to locate @baci\/storefront-compiler/);
    } finally {
      rmSync(sandboxRoot, { recursive: true, force: true });
      rmSync(emptyRoot, { recursive: true, force: true });
    }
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
      buildDeclaredAssetsMap(new Set(['catalog-product-hero', remapped]), {
        'catalog-product-hero': remapped,
      })
    ).toThrow(/Invalid assetIdAliases entry/);
  });
});
