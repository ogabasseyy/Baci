import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import {
  COMPILER_ROOT,
  createClosedStorefrontGraphPlugin,
  resolveCompilerPackageRoot,
} from './closed-graph-plugin';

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

  it('resolves bundled sandbox rootfs directories containing node_modules/@baci/experience-sdk and fails closed otherwise', () => {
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
      mkdirSync(sdkDir, { recursive: true });
      writeFileSync(
        path.join(sdkDir, 'package.json'),
        JSON.stringify({ name: '@baci/experience-sdk' })
      );
      mkdirSync(nestedWorkerDir, { recursive: true });
      // Without pinned runner root (@baci/web or /opt/experience), unpinned ancestor is rejected
      expect(() => resolveCompilerPackageRoot(nestedWorkerDir)).toThrow(
        /Unable to locate @baci\/storefront-compiler/
      );
      writeFileSync(
        path.join(sandboxRoot, 'package.json'),
        JSON.stringify({ name: '@baci/web' })
      );
      expect(resolveCompilerPackageRoot(nestedWorkerDir)).toBe(sandboxRoot);
      expect(() => resolveCompilerPackageRoot(emptyRoot)).toThrow(
        /Unable to locate @baci\/storefront-compiler/
      );
    } finally {
      rmSync(sandboxRoot, { recursive: true, force: true });
      rmSync(emptyRoot, { recursive: true, force: true });
    }
  });
});
