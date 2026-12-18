import { describe, expect, it } from 'vitest';
import { StorefrontCompilerError } from './closed-graph-plugin';
import { prebundleMerchantEntrySource } from './prebundle-merchant-entry';

describe('prebundle-merchant-entry', () => {
  it('prebundles client and worker entries with external singletons and rejects graph escapes', async () => {
    const files = new Map([
      [
        'src/App.tsx',
        `import { useCommerce } from '@baci/experience-sdk'; export default function App() { const c = useCommerce(); return <main>{typeof c}</main>; }`,
      ],
    ]);
    const workerOut = await prebundleMerchantEntrySource({
      entry: 'src/App.tsx',
      virtualFiles: files,
      declaredPackages: new Set(['react', '@baci/experience-sdk']),
      declaredAssetIds: new Set(),
      targetRuntime: 'worker',
    });
    expect(workerOut).toContain('@baci/experience-sdk');

    await expect(
      prebundleMerchantEntrySource({
        entry: 'src/App.tsx',
        virtualFiles: new Map([
          ['src/App.tsx', `import fs from 'node:fs'; export default () => fs;`],
        ]),
        declaredPackages: new Set(['react']),
        declaredAssetIds: new Set(),
        targetRuntime: 'client',
      })
    ).rejects.toBeInstanceOf(StorefrontCompilerError);

    // Non-literal dynamic import(expr) is rejected instead of escaping into output
    await expect(
      prebundleMerchantEntrySource({
        entry: 'src/App.tsx',
        virtualFiles: new Map([
          [
            'src/App.tsx',
            `const modPath = './feature'; export const load = () => import(modPath); export default () => null;`,
          ],
        ]),
        declaredPackages: new Set(['react']),
        declaredAssetIds: new Set(),
        targetRuntime: 'client',
      })
    ).rejects.toBeInstanceOf(StorefrontCompilerError);

    // Resolved virtual dynamic import('./Card') and declared singleton import('react') succeed
    const dynamicOk = await prebundleMerchantEntrySource({
      entry: 'src/App.tsx',
      virtualFiles: new Map([
        [
          'src/App.tsx',
          `export const loadCard = () => import('./Card'); export const loadReact = () => import('react'); export default () => null;`,
        ],
        ['src/Card.tsx', `export const label = 'ok';`],
      ]),
      declaredPackages: new Set(['react']),
      declaredAssetIds: new Set(),
      targetRuntime: 'client',
    });
    expect(dynamicOk).toContain('import("react")');

    // Cross-module exported asset prefix + undeclared asset suffix is rejected across linked merchant files
    await expect(
      prebundleMerchantEntrySource({
        entry: 'src/App.tsx',
        virtualFiles: new Map([
          ['src/paths.ts', `export const assetPrefix = '/assets/';`],
          [
            'src/App.tsx',
            `import { assetPrefix } from './paths'; export default function App() { return <img src={assetPrefix + 'undeclared-banner'} alt="x" />; }`,
          ],
        ]),
        declaredPackages: new Set(['react']),
        declaredAssetIds: new Set(['hero-banner']),
        targetRuntime: 'client',
      })
    ).rejects.toThrow(/Undeclared asset URL/);
  });
});
