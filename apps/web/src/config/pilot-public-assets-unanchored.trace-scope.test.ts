import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { unanchoredCandidatePublicDirs } from './pilot-public-assets-unanchored';

// The general guard is the build-output check
// (.github/scripts/assert-server-trace-scope.mjs), which fails any build
// whose server traces ship app source. This test pins the exact fix in
// the file that caused the 251.5 MB function (PR #4545).
const source = readFileSync(
  new URL('./pilot-public-assets-unanchored.ts', import.meta.url),
  'utf8'
);

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('bugfix: instrumentation traced the whole app into every function', () => {
  it('joins only literal paths to the cwd, in the original check order', () => {
    // Act
    const cwdJoins = [...source.matchAll(/join\(cwd,([^)]*)\)/g)].map((match) =>
      match[1].trim()
    );

    // Assert
    expect(cwdJoins).toEqual([
      "'public'",
      "'next.config.ts'",
      "'next.config.mjs'",
      "'next.config.js'",
      "'next.config.cjs'",
      "'public'",
    ]);
  });

  it.each([
    'next.config.ts',
    'next.config.mjs',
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
