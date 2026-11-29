import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { unanchoredCandidatePublicDirs } from './pilot-public-assets-unanchored';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const CWD_PATH_CALL =
  /\b(?:join|resolve)\(\s*(?:cwd|process\.cwd\(\))\s*,([^()]*)\)/g;
const STRING_LITERAL = /^\s*(?:'[^']*'|"[^"]*")\s*$/;

// The startup-gate modules reachable from instrumentation.ts. Any server
// file can cause the same problem, but these run in every function.
function instrumentationBootSources(): string[] {
  const isSource = (name: string) =>
    name.endsWith('.ts') && !name.includes('.test.');
  const root = readdirSync(srcDir)
    .filter((name) => name.startsWith('instrumentation') && isSource(name))
    .map((name) => join(srcDir, name));
  const config = readdirSync(join(srcDir, 'config'))
    .filter((name) => name.startsWith('pilot-public-assets') && isSource(name))
    .map((name) => join(srcDir, 'config', name));
  return [...root, ...config];
}

function computedCwdPaths(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(CWD_PATH_CALL)) {
    const segments = match[1].split(',').filter((part) => part.trim());
    if (!segments.every((part) => STRING_LITERAL.test(part))) {
      found.push(match[0]);
    }
  }
  return found;
}

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('bugfix: instrumentation traced the whole app into every function', () => {
  it('flags a computed path segment joined to the cwd', () => {
    // Arrange: the exact call shape that made Turbopack trace apps/web.
    const buggy = '].some((file) => stats(join(cwd, file))?.isFile())';

    // Act
    const found = computedCwdPaths(buggy);

    // Assert
    expect(found).toEqual(['join(cwd, file)']);
    expect(computedCwdPaths("join(cwd, 'next.config.ts')")).toEqual([]);
  });

  it('keeps every cwd path in the instrumentation boot chain literal', () => {
    // Arrange
    const files = instrumentationBootSources();
    expect(files.length).toBeGreaterThan(3);

    // Act
    const offenders = files.flatMap((file) =>
      computedCwdPaths(readFileSync(file, 'utf8')).map(
        (call) => `${file.slice(srcDir.length + 1)}: ${call}`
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
