import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeVercelFunctions, formatReport } from './assert-vercel-function-size.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'assert-vercel-function-size.mjs');
const MIB = 1024 * 1024;

function write(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.alloc(bytes));
}

// A project root with prebuilt output. `functions` maps a function name
// to { files: { projectPath: bytes }, inside: { funcPath: bytes } }.
function createFixture(functions, aliases = {}) {
  const root = mkdtempSync(join(tmpdir(), 'vercel-function-size-'));
  const functionsDir = join(root, '.vercel/output/functions');
  for (const [name, { files = {}, inside = {} }] of Object.entries(functions)) {
    const funcDir = join(functionsDir, `${name}.func`);
    const filePathMap = {};
    for (const [path, bytes] of Object.entries(files)) {
      write(join(root, path), bytes);
      filePathMap[path] = path;
    }
    for (const [path, bytes] of Object.entries(inside)) write(join(funcDir, path), bytes);
    mkdirSync(funcDir, { recursive: true });
    writeFileSync(join(funcDir, '.vc-config.json'), JSON.stringify({ handler: 'index.js', filePathMap }));
  }
  for (const [alias, target] of Object.entries(aliases)) {
    const path = join(functionsDir, `${alias}.func`);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(join(functionsDir, `${target}.func`), path);
  }
  return root;
}

function withFixture(functions, aliases, run) {
  const root = createFixture(functions, aliases);
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('fails a grouped function whose routes are each small but whose union is over', () => {
  // Arrange: two routes of 0.6 MiB each share one packaged function.
  const routeA = { 'apps/web/.next/server/app/a/page.js': 0.6 * MIB };
  const routeB = { 'apps/web/.next/server/app/b/page.js': 0.6 * MIB };
  withFixture({ 'group-a-b': { files: { ...routeA, ...routeB } } }, { 'b/page': 'group-a-b' }, (root) => {
    // Act
    const result = analyzeVercelFunctions({ root, maxMib: 1 });
    const { ok, lines } = formatReport(result);

    // Assert
    assert.equal(ok, false);
    assert.equal(result.functions.length, 1);
    assert.equal(result.oversized[0].name, 'group-a-b.func');
    assert.equal(result.oversized[0].aliases, 2);
    assert.ok(Math.abs(result.oversized[0].mib - 1.2) < 0.01);
    assert.ok(lines.some((line) => line.includes('over the 1 MiB ceiling')));
  });
});

test('measures an aliased function once, at its target', () => {
  withFixture(
    { real: { files: { 'node_modules/next/dist/server.js': 0.5 * MIB } } },
    { 'x/one': 'real', 'y/two': 'real' },
    (root) => {
      const result = analyzeVercelFunctions({ root, maxMib: 1 });
      assert.equal(result.functions.length, 1);
      assert.equal(result.functions[0].name, 'real.func');
      assert.equal(result.functions[0].aliases, 3);
      assert.equal(formatReport(result).ok, true);
    }
  );
});

test('sums the .func folder and every filePathMap source, as the Vercel CLI does', () => {
  withFixture(
    {
      fn: {
        files: { 'apps/web/src/lib/cache/handler.mjs': 0.25 * MIB },
        inside: { '___next_launcher.cjs': 0.25 * MIB, 'apps/web/src/lib/cache/handler.mjs': 0.25 * MIB },
      },
    },
    {},
    (root) => {
      const [fn] = analyzeVercelFunctions({ root }).functions;
      // launcher + .vc-config.json + handler.mjs inside + handler.mjs mapped:
      // Vercel adds the folder and the map with no de-duplication.
      assert.ok(fn.mib > 0.75 && fn.mib < 0.76, `got ${fn.mib}`);
      assert.equal(fn.fileCount, 4);
    }
  );
});

test('passes functions under the ceiling and lists the largest first', () => {
  withFixture(
    {
      small: { files: { 'a.js': 0.1 * MIB } },
      large: { files: { 'b.js': 0.4 * MIB } },
    },
    {},
    (root) => {
      const { ok, lines } = formatReport(analyzeVercelFunctions({ root, maxMib: 1 }));
      assert.equal(ok, true, lines.join('\n'));
      assert.match(lines[1], /large\.func/);
      assert.match(lines[2], /small\.func/);
    }
  );
});

test('fails when the output has no functions', () => {
  const root = mkdtempSync(join(tmpdir(), 'vercel-function-size-'));
  mkdirSync(join(root, '.vercel/output/functions'), { recursive: true });
  try {
    const { ok, lines } = formatReport(analyzeVercelFunctions({ root }));
    assert.equal(ok, false);
    assert.match(lines[0], /No packaged functions found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the CLI exits 1 on an oversized function and on a missing output', () => {
  withFixture({ big: { files: { 'big.bin': 2 * MIB } } }, {}, (root) => {
    const run = spawnSync(process.execPath, [script, '--root', root, '--max-mib', '1'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /::error::big\.func is 2\.00 MiB uncompressed/);
  });
  const missing = spawnSync(process.execPath, [script, '--root', join(tmpdir(), 'no-such-root')], {
    encoding: 'utf8',
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /does not exist/);
});

test('fails on an alias whose target is missing instead of skipping it', () => {
  withFixture({ real: { files: { 'real.bin': 1024 } } }, { 'ghost/page': 'missing' }, (root) => {
    const result = analyzeVercelFunctions({ root, maxMib: 1 });
    assert.deepEqual(result.dangling, ['ghost/page.func']);
    const report = formatReport(result);
    assert.equal(report.ok, false);
    assert.ok(report.lines.some((line) => /::error::ghost\/page\.func could not be measured/.test(line)));
  });
});

test('the CLI rejects an option given without a value', () => {
  for (const args of [['--root'], ['--output', '--max-mib', '1'], ['--max-mib']]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.notEqual(run.status, 0, args.join(' '));
    assert.match(run.stderr, /needs a value/, args.join(' '));
  }
});

test('fails on a .func entry that is not a directory instead of skipping it', () => {
  withFixture({ real: { files: { 'real.bin': 1024 } } }, {}, (root) => {
    writeFileSync(join(root, '.vercel/output/functions/stray.func'), 'not a function');
    const result = analyzeVercelFunctions({ root, maxMib: 1 });
    assert.deepEqual(result.dangling, ['stray.func']);
    assert.equal(formatReport(result).ok, false);
  });
});

test('counts a symlink inside a .func at its target size, as the Vercel CLI does', () => {
  withFixture({ fn: { inside: { 'real.bin': 0.5 * MIB } } }, {}, (root) => {
    const funcDir = join(root, '.vercel/output/functions/fn.func');
    symlinkSync(join(funcDir, 'real.bin'), join(funcDir, 'link.bin'));
    const [fn] = analyzeVercelFunctions({ root }).functions;
    assert.ok(fn.mib > 1 && fn.mib < 1.01, `got ${fn.mib}`);
  });
});
