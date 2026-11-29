import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { computedCwdPaths } from './cwd-path-trace-scan.test-support';
import { unanchoredCandidatePublicDirs } from './pilot-public-assets-unanchored';
import {
  runtimeImportGraph,
  runtimeImportSpecifiers,
} from './runtime-import-graph.test-support';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('bugfix: instrumentation traced the whole app into every function', () => {
  it.each([
    // The exact call shape that made Turbopack trace apps/web.
    ['].some((file) => stats(join(cwd, file))?.isFile())', 'join(cwd, file)'],
    ['stats(join(cwd, configName()))', 'join(cwd, configName())'],
    ['stats(join(cwd, files.at(0)))', 'join(cwd, files.at(0))'],
    [
      "resolve(process.cwd(), 'public', name)",
      "resolve(process.cwd(), 'public', name)",
    ],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
    ['join(cwd, `next.config.${ext}`)', 'join(cwd, `next.config.${ext}`)'],
    ['const root = process.cwd(); join(root, file)', 'join(root, file)'],
    ['path.join(cwd, [a, b][0])', 'path.join(cwd, [a, b][0])'],
    [
      "import { join as pathJoin } from 'node:path'; pathJoin(process.cwd(), file)",
      'pathJoin(process.cwd(), file)',
    ],
    ["import { resolve as r, sep } from 'path'; r(cwd, file)", 'r(cwd, file)'],
    ["import * as p from 'node:path'; p.join(cwd, file)", 'p.join(cwd, file)'],
    [
      "import nodePath from 'path'; nodePath.resolve(cwd, file)",
      'nodePath.resolve(cwd, file)',
    ],
  ])('flags a computed cwd segment in %s', (source, expected) => {
    // Act
    const found = computedCwdPaths(source);

    // Assert
    expect(found).toEqual([expected]);
  });

  it.each([
    "stats(join(cwd, 'next.config.ts'))?.isFile()",
    "join(process.cwd(), 'public', '__pilot', 'fillers')",
    'join(cwd, `public`)',
    '// join(cwd, file) in a comment',
    "join(dirname(resolve(entry)), 'public')",
    "import { join as pathJoin } from 'node:path'; pathJoin(cwd, 'public')",
    'parts.join(cwd)',
  ])('accepts a literal or non-cwd path in %s', (source) => {
    expect(computedCwdPaths(source)).toEqual([]);
  });

  it('collects runtime imports and skips type-only ones', () => {
    // Arrange
    const source = [
      "import type { A } from './types';",
      "export type { B } from './more-types';",
      "import { join } from 'node:path';",
      "import { c } from '@/config/c';",
      "export { d } from './d';",
      "import './side-effect';",
      "const e = await import('@/lib/e');",
    ].join('\n');

    // Act
    const specifiers = runtimeImportSpecifiers(source);

    // Assert
    expect(specifiers).toEqual([
      'node:path',
      '@/config/c',
      './d',
      './side-effect',
      '@/lib/e',
    ]);
  });

  it('walks the instrumentation graph through @/, dynamic and workspace imports', () => {
    // Act
    const graph = runtimeImportGraph(srcDir, 'instrumentation.ts');

    // Assert: the transitive boot modules are in scope, not just pilot-*.
    expect(graph).toEqual(
      expect.arrayContaining([
        'instrumentation.ts',
        'instrumentation-pilot-boot.ts',
        'config/pilot-lab-enabled.ts',
        'config/pilot-public-assets-roots.ts',
        'config/pilot-public-assets-unanchored.ts',
        'schemas/experience-tools.ts',
        '../../../packages/shared/src/experience/index.ts',
      ])
    );
    expect(graph.some((file) => file.includes('.test.'))).toBe(false);
  });

  it('keeps every cwd path in the instrumentation import graph literal', () => {
    // Arrange
    const files = runtimeImportGraph(srcDir, 'instrumentation.ts');

    // Act
    const offenders = files.flatMap((file) =>
      computedCwdPaths(readFileSync(join(srcDir, file), 'utf8')).map(
        (call) => `${file}: ${call}`
      )
    );

    // Assert
    expect(offenders).toEqual([]);
  });

  it.each([
    'next.config.ts',
    'next.config.js',
    'next.config.cjs',
  ])('still treats a cwd holding %s as the app root', (configFile) => {
    // Arrange
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pilot-trace-')));
    roots.push(dir);
    writeFileSync(join(dir, configFile), 'module.exports = {};');
    const previousCwd = process.cwd();
    process.chdir(dir);

    try {
      // Act
      const candidates = unanchoredCandidatePublicDirs();

      // Assert
      expect(candidates).toContain(join(dir, 'public'));
    } finally {
      process.chdir(previousCwd);
    }
  });
});
