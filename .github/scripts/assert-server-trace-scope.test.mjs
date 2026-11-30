import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeServerTraces,
  forbiddenReason,
  formatReport,
} from './assert-server-trace-scope.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'assert-server-trace-scope.mjs');

// A miniature apps/web with a built .next: `traces` maps each .nft.json
// (relative to .next) to the files it lists (relative to apps/web).
function createFixture(traces, sizes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'server-trace-scope-'));
  const web = join(root, 'apps/web');
  const write = (path, bytes = 16) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.alloc(bytes));
  };
  for (const [trace, files] of Object.entries(traces)) {
    const tracePath = join(web, '.next', trace);
    write(tracePath.replace(/\.nft\.json$/, ''));
    for (const file of files) write(join(web, file), sizes[file]);
    mkdirSync(dirname(tracePath), { recursive: true });
    const listed = files.map((file) => relative(dirname(tracePath), join(web, file)));
    writeFileSync(tracePath, JSON.stringify({ version: 1, files: listed }));
  }
  return { root, nextDir: join(web, '.next') };
}

const runtimeFiles = [
  '.next/server/chunks/ssr/page.js',
  '../../node_modules/next/dist/server/next-server.js',
  'src/lib/cache/remote-cache-handler.mjs',
  'public/logo.png',
  'next.config.ts',
];

// The traced shape of the failed 60f69e20 release: instrumentation pulled
// in the whole app directory.
const wholeProjectFiles = [
  'src/ai/abortable-delay.ts',
  'src/ai/abortable-delay.test.ts',
  'docs/AI_VECTOR_ARCHITECTURE.md',
  'orphaned_images_sample/productImages-1735814151391.png',
  'tools/builder-auth/README.md',
  'mcp-server/Dockerfile',
  'tests/ai/chat-tool-handlers.test-support.ts',
];

test('fails on the whole-project trace shape of the failed release', () => {
  // Arrange
  const { root, nextDir } = createFixture({
    'server/instrumentation.js.nft.json': [...runtimeFiles, ...wholeProjectFiles],
    'server/app/page.js.nft.json': runtimeFiles,
  });

  try {
    // Act
    const result = analyzeServerTraces({ nextDir });
    const { ok, lines } = formatReport(result);

    // Assert
    assert.equal(ok, false);
    assert.deepEqual(
      result.violations.map((violation) => violation.trace),
      ['server/instrumentation.js.nft.json']
    );
    const reasons = [...result.violations[0].reasons.keys()].sort();
    assert.deepEqual(reasons, [
      'app source (src/)',
      'non-runtime directory (docs/)',
      'non-runtime directory (mcp-server/)',
      'non-runtime directory (orphaned_images_sample/)',
      'non-runtime directory (tests/)',
      'non-runtime directory (tools/)',
      'test file',
    ]);
    assert.ok(lines.some((line) => line.includes('Dynamic filesystem access')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('passes the fixed shape: runtime files, public/ and the cache handler', () => {
  // Arrange
  const { root, nextDir } = createFixture({
    'server/instrumentation.js.nft.json': runtimeFiles,
    'server/app/page.js.nft.json': runtimeFiles,
  });

  try {
    // Act
    const { ok, lines } = formatReport(analyzeServerTraces({ nextDir }));

    // Assert
    assert.equal(ok, true, lines.join('\n'));
    assert.match(lines[0], /Checked 2 server traces/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails a function over the size ceiling and names it', () => {
  // Arrange: 2 MiB of traced files against a 1 MiB ceiling.
  const { root, nextDir } = createFixture(
    { 'server/app/big/page.js.nft.json': ['public/huge.bin'] },
    { 'public/huge.bin': 2 * 1024 * 1024 }
  );

  try {
    // Act
    const result = analyzeServerTraces({ nextDir, maxMib: 1 });
    const { ok, lines } = formatReport(result);

    // Assert
    assert.equal(ok, false);
    assert.equal(result.oversized[0].trace, 'server/app/big/page.js.nft.json');
    assert.ok(lines.some((line) => line.includes('over the 1 MiB ceiling')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when the build produced no traces at all', () => {
  // Arrange
  const root = mkdtempSync(join(tmpdir(), 'server-trace-scope-'));
  mkdirSync(join(root, 'apps/web/.next/server'), { recursive: true });

  try {
    // Act
    const { ok, lines } = formatReport(
      analyzeServerTraces({ nextDir: join(root, 'apps/web/.next') })
    );

    // Assert
    assert.equal(ok, false);
    assert.match(lines[0], /No \.nft\.json traces found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('allows the known lab fixture references only in pilot-lab and instrumentation traces', () => {
  const labFile = 'tests/checkout-browser/harness/public/phone.svg';
  const labTest = 'src/lib/payments/payment-ingress-contract-generations-migration.test.ts';
  assert.equal(forbiddenReason(labFile, 'server/app/pilot-lab/page.js.nft.json'), null);
  // The exact shape of the first real CI build (run 46330837779).
  assert.equal(forbiddenReason(labFile, 'server/instrumentation.js.nft.json'), null);
  assert.equal(forbiddenReason(labTest, 'server/instrumentation.js.nft.json'), null);
  // Exact files only: anything else in the harness folder still fails.
  assert.equal(
    forbiddenReason('tests/checkout-browser/harness/public/huge-video.mp4', 'server/instrumentation.js.nft.json'),
    'non-runtime directory (tests/)'
  );
  assert.equal(
    forbiddenReason('tests/e2e/other.spec.ts', 'server/instrumentation.js.nft.json'),
    'test file'
  );
  assert.equal(
    forbiddenReason(labFile, 'server/app/api/orders/route.js.nft.json'),
    'non-runtime directory (tests/)'
  );
  assert.equal(forbiddenReason('src/lib/cache/remote-cache-handler.mjs'), null);
  assert.equal(forbiddenReason('src/lib/cache/remote-cache-handler.ts'), 'app source (src/)');
  assert.equal(forbiddenReason('../../node_modules/next/dist/x.test.js'), null);
});

test('the CLI exits non-zero with a clear message on the failing shape', () => {
  // Arrange
  const { root, nextDir } = createFixture({
    'server/instrumentation.js.nft.json': [...runtimeFiles, ...wholeProjectFiles],
  });

  try {
    // Act
    const run = spawnSync(process.execPath, [script, '--next-dir', nextDir], { encoding: 'utf8' });

    // Assert
    assert.equal(run.status, 1);
    assert.match(run.stdout, /::error::server\/instrumentation\.js\.nft\.json traces/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the CLI rejects a missing .next directory and bad arguments', () => {
  const missing = spawnSync(process.execPath, [script, '--next-dir', join(tmpdir(), 'no-such-next-dir')], {
    encoding: 'utf8',
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /does not exist/);

  const bad = spawnSync(process.execPath, [script, '--max-mib', '0'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
});

test('checks traced files outside apps/web against repository rules', () => {
  // Shared packages and anything outside the repository stay allowed.
  assert.equal(forbiddenReason('../../packages/shared/src/index.ts'), null);
  assert.equal(forbiddenReason('../../package.json'), null);
  assert.equal(forbiddenReason('../../../outside-the-repo/file.js'), null);
  // Tests, docs, migrations, CI files and other apps do not.
  assert.equal(forbiddenReason('../../packages/shared/src/money.test.ts'), 'test file');
  // Only package.json and src/dist/lib of a package; never native code,
  // docs or test fixtures.
  assert.equal(forbiddenReason('../../packages/shared/package.json'), null);
  assert.equal(forbiddenReason('../../packages/shared/dist/index.js'), null);
  assert.equal(
    forbiddenReason('../../packages/tiktok-business/ios/BaciTikTokBusinessModule.swift'),
    'non-runtime package file (packages/tiktok-business/)'
  );
  assert.equal(
    forbiddenReason('../../packages/shared/src/test-fixtures/builder-ai-edit.ts'),
    'non-runtime package file (packages/shared/)'
  );
  assert.equal(forbiddenReason('../../packages/shared/README.md'), 'non-runtime package file (packages/shared/)');
  assert.equal(forbiddenReason('../../docs/partners/delivery-api.openapi.yaml'), 'repository directory outside the app (docs/)');
  assert.equal(forbiddenReason('../../supabase/migrations/1_init.sql'), 'repository directory outside the app (supabase/)');
  assert.equal(forbiddenReason('../../.github/scripts/x.mjs'), 'repository directory outside the app (.github/)');
  assert.equal(forbiddenReason('../mobile-admin/app/index.tsx'), 'another app (apps/mobile-admin/)');
  // Any other repository folder fails closed.
  assert.equal(forbiddenReason('../../scripts/seed.ts'), 'repository directory outside the app (scripts/)');
  assert.equal(forbiddenReason('../../vps-workers/run.mjs'), 'repository directory outside the app (vps-workers/)');
  assert.equal(forbiddenReason('../../tools/x.mjs'), 'repository directory outside the app (tools/)');
});

test('the CLI rejects an option given without a value', () => {
  for (const args of [['--next-dir'], ['--next-dir', '--max-mib', '100'], ['--max-mib']]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.notEqual(run.status, 0, args.join(' '));
    assert.match(run.stderr, /needs a value/, args.join(' '));
  }
});

test('warns on unreadable traced files, and fails when the instrumentation trace is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'trace-scope-missing-'));
  try {
    const nextDir = join(root, 'apps/web/.next');
    mkdirSync(join(nextDir, 'server/app/a'), { recursive: true });
    writeFileSync(join(nextDir, 'server/app/a/page.js'), 'x');
    writeFileSync(
      join(nextDir, 'server/app/a/page.js.nft.json'),
      JSON.stringify({ version: 1, files: ['../../../../node_modules/gone/index.js'] })
    );
    const result = analyzeServerTraces({ nextDir });
    assert.equal(result.missingFiles, 1);
    assert.equal(result.missingShared.length, 2);
    const report = formatReport(result);
    assert.equal(report.ok, false);
    assert.ok(report.lines.some((line) => /::warning::1 traced file\(s\) could not be read/.test(line)));
    assert.ok(report.lines.some((line) => /::error::server\/instrumentation\.js\.nft\.json is missing/.test(line)));
    assert.ok(report.lines.some((line) => /::warning::Shared trace next-minimal-server\.js\.nft\.json is missing/.test(line)));

    // With the instrumentation trace present, unreadable files only warn.
    writeFileSync(join(nextDir, 'server/instrumentation.js'), 'x');
    writeFileSync(join(nextDir, 'server/instrumentation.js.nft.json'), JSON.stringify({ version: 1, files: [] }));
    assert.equal(formatReport(analyzeServerTraces({ nextDir })).ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed on any app directory other than public/ and src/', () => {
  assert.equal(forbiddenReason('samsung_deploy_stage/phone.png'), 'non-runtime directory (samsung_deploy_stage/)');
  assert.equal(forbiddenReason('experience-runtime/build.mjs'), 'non-runtime directory (experience-runtime/)');
  assert.equal(forbiddenReason('public/images/logo.png'), null);
  assert.equal(forbiddenReason('package.json'), null);
  assert.equal(forbiddenReason('next.config.ts'), null);
});
