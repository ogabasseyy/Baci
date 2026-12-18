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

// This test pins the exact fix in the file that caused the 251.5 MB
// function (PR #4545). The proof that it works is the build itself: the
// Turbopack "Dynamic filesystem access causes tracing of the whole
// project" warning must not appear in the build log.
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
  // Source without comments and with whitespace collapsed, so formatting
  // changes neither break nor bypass the checks below.
  //
  // Blind spot, on purpose: this pin only sees `join(...)` calls (up to
  // two nesting levels). A dynamic path built another way (resolve(cwd,
  // name), a template literal, string concatenation, an aliased import)
  // would pass it. A green pin is NOT proof that the file has no dynamic
  // filesystem access; only the build log's absence of the Turbopack
  // warning is.
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ');
  const joinArgs = [
    ...code.matchAll(
      /\bjoin\(([^()]*(?:\([^()]*(?:\([^()]*\))?[^()]*\))?[^()]*)\)/g
    ),
  ].map((match) => match[1].split(',').map((part) => part.trim()));

  it('joins only string literals to the cwd', () => {
    // Act
    const cwdJoins = joinArgs.filter(([first]) => first === 'cwd');

    // Assert
    expect(cwdJoins.length).toBeGreaterThan(0);
    for (const [, ...rest] of cwdJoins) {
      expect(rest.length).toBeGreaterThan(0);
      for (const part of rest) expect(part).toMatch(/^'[^']*'$/);
    }
  });

  it('opts every root-level config check out of Turbopack tracing', () => {
    // Act: the raw source, since the check is about the comment itself.
    const configJoins = [
      ...source
        .replace(/\s+/g, ' ')
        .matchAll(/join\(([^)]*'next\.config\.[a-z]+')\)/g),
    ].map((match) => match[1]);

    // Assert
    expect(configJoins).toHaveLength(4);
    for (const args of configJoins) {
      expect(args).toMatch(/^\/\* turbopackIgnore: true \*\/ cwd, /);
    }
  });

  it('opts the server-adjacent check out of Turbopack tracing', () => {
    // Act
    const flat = source.replace(/\s+/g, ' ');

    // Assert
    expect(flat).toContain(
      "join( /* turbopackIgnore: true */ dirname(resolve(entry)), 'public' )"
    );
  });

  it('roots every other join at the server entry with a literal folder name', () => {
    // Act
    const otherJoins = joinArgs.filter(([first]) => first !== 'cwd');

    // Assert
    expect(otherJoins).toEqual([['dirname(resolve(entry))', "'public'"]]);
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
