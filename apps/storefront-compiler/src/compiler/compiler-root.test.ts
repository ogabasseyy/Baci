import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveCompilerPackageRoot } from './compiler-root';

describe('compiler-root', () => {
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
      // or a nested compiler-named package directory exists beneath it.
      mkdirSync(path.join(nestedWorkerDir, 'src/compiler'), {
        recursive: true,
      });
      writeFileSync(
        path.join(nestedWorkerDir, 'package.json'),
        JSON.stringify({ name: '@baci/storefront-compiler' })
      );
      writeFileSync(
        path.join(nestedWorkerDir, 'src/compiler/closed-graph-plugin.ts'),
        'export const fake = true;\n'
      );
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
      // Pinned sandbox root wins over nested compiler-named package directory once SDK is verified
      expect(resolveCompilerPackageRoot(nestedWorkerDir, [sandboxRoot])).toBe(
        realpathSync(sandboxRoot)
      );
      rmSync(path.join(nestedWorkerDir, 'package.json'), { force: true });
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
});
