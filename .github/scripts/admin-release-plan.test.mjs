import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('./admin-release-plan.mjs', import.meta.url),
);
const sheet = 'apps/mobile-admin/components/orders/ShipOrderSheet.tsx';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'admin-release-plan-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');

  function commit(files) {
    for (const [path, contents] of Object.entries(files)) {
      const file = join(cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents);
    }
    git('add', '--all');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'fixture',
    );
    return git('rev-parse', 'HEAD');
  }

  const baseline = commit({ [sheet]: 'signed binary' });
  const receipt = JSON.stringify({
    sha: baseline,
    runtime: '2.0.627-sdk58-rn0880',
    storeBuild: '2.0.627 (627)',
  });

  function report(env = {}) {
    const summary = join(cwd, '.git', 'summary');
    writeFileSync(summary, '');
    execFileSync(process.execPath, [script], {
      cwd,
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: summary,
        ADMIN_RELEASE_CANDIDATE: git('rev-parse', 'HEAD'),
        ADMIN_RELEASE_PREVIEW_BASE: '',
        ADMIN_IOS_STORE_BASELINE: receipt,
        ADMIN_ANDROID_STORE_BASELINE: receipt,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return readFileSync(summary, 'utf8');
  }

  return { baseline, commit, cwd, git, report };
}

test('the planner rejects a candidate passed as a symbolic revision', (t) => {
  const repo = fixture(t);
  repo.commit({ [sheet]: 'candidate' });
  const module = new URL('./admin-release-plan.mjs', import.meta.url);
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { plan } from ${JSON.stringify(module.href)};
      const options = { platform: 'iOS', candidate: 'HEAD', previewBase: ${JSON.stringify(repo.baseline)} };
      process.stdout.write(JSON.stringify(plan(options)));`,
    ],
    { cwd: repo.cwd, encoding: 'utf8' },
  );
  assert.equal(JSON.parse(output).status, 'Unknown');
});

test('classifies the entire deployed-to-candidate diff per platform', (t) => {
  const repo = fixture(t);
  const androidBuild = repo.commit({
    'apps/mobile-admin/ios/Baci/Info.plist': 'new permission',
  });
  const candidate = repo.commit({ [sheet]: 'new shipping layout' });
  const result = repo.report({
    ADMIN_ANDROID_STORE_BASELINE: JSON.stringify({
      sha: androidBuild,
      runtime: '2.0.601-sdk58-rn0880',
      storeBuild: '2.0.601 (601)',
    }),
  });
  assert.match(result, /\| iOS \| Native review \|/);
  assert.match(result, /\| Android \| OTA candidate \|/);
  assert.match(result, new RegExp(repo.baseline));
  assert.match(result, new RegExp(candidate));
  assert.match(result, /2\.0\.601-sdk58-rn0880/);
  assert.match(result, /fingerprint/i);
});

test('flags workspace dependencies, build inputs, and new Admin directories for review', (t) => {
  const repo = fixture(t);
  repo.commit({
    'pnpm-lock.yaml': 'new dependency',
    'packages/tiktok-business/plugin.ts': 'plugin',
    'apps/mobile-admin/new-build-input/config.ts': 'unknown native impact',
    'apps/mobile-admin/assets/images/notification-icon.png':
      'native notification icon',
  });
  const result = repo.report();
  assert.match(result, /\| iOS \| Native review \|/);
  assert.match(result, /\| Android \| Native review \|/);
  for (const path of [
    'pnpm-lock.yaml',
    'packages/tiktok-business/plugin.ts',
    'new-build-input/config.ts',
    'notification-icon.png',
  ]) {
    assert.ok(result.includes(path));
  }
});

test('keeps PR/base previews separate from store runtime evidence', (t) => {
  const repo = fixture(t);
  repo.commit({ [sheet]: 'new shipping layout' });
  const result = repo.report({ ADMIN_RELEASE_PREVIEW_BASE: repo.baseline });
  assert.match(result, /\| iOS \| OTA candidate \|/);
  assert.match(result, /preview/i);
  assert.doesNotMatch(result, /2\.0\.627-sdk58-rn0880/);
});

test('reports unknown for a missing, invalid, or unrelated store baseline', (t) => {
  const repo = fixture(t);
  repo.git('switch', '-c', 'unrelated');
  const unrelated = repo.commit({ [sheet]: 'unrelated build' });
  repo.git('switch', 'main');
  repo.commit({ [sheet]: 'new shipping layout' });
  for (const baseline of [
    '',
    'broken JSON',
    JSON.stringify({
      sha: unrelated,
      runtime: '2.0.627-sdk58-rn0880',
      storeBuild: '627',
    }),
  ]) {
    const result = repo.report({ ADMIN_IOS_STORE_BASELINE: baseline });
    assert.match(result, /\| iOS \| Unknown \|/);
    assert.match(result, /\| Android \| OTA candidate \|/);
  }
});

test('ignores unrelated repository paths and flags removal of native code during a rename', (t) => {
  const repo = fixture(t);
  repo.commit({ 'apps/mobile-storefront/app/index.tsx': 'storefront' });
  assert.match(repo.report(), /\| iOS \| No Admin changes \|/);

  const oldPath = 'apps/mobile-admin/ios/legacy.swift';
  const nativeBaseline = repo.commit({ [oldPath]: 'legacy' });
  repo.git('mv', oldPath, 'apps/mobile-admin/components/orders/legacy.ts');
  repo.commit({});
  const result = repo.report({ ADMIN_RELEASE_PREVIEW_BASE: nativeBaseline });
  assert.match(result, /\| iOS \| Native review \|/);
  assert.match(result, /\| Android \| OTA candidate \|/);
  assert.match(result, /legacy\.swift/);
});

test('ignores Metro-excluded tests and packages outside the Admin dependency graph', (t) => {
  const repo = fixture(t);
  repo.commit({
    'apps/mobile-admin/components/orders/ShipOrderSheet.test.tsx': 'test',
    'apps/mobile-admin/plugins/with-admin-tiktok-business.test.js': 'plugin test',
    'apps/mobile-admin/plugins/other.spec.mjs': 'module test',
    'apps/mobile-admin/fastlane/main_release_runs.test.rb': 'Fastlane tests',
    'apps/mobile-admin/components/orders/example.spec.ts': 'spec',
    'apps/mobile-admin/components/__tests__/fixture.ts': 'fixture',
    'apps/mobile-admin/vitest.config.ts': 'vitest configuration',
    'apps/mobile-admin/jest.config.js': 'jest configuration',
    'packages/experience-sdk/src/example.ts': 'web SDK',
  });
  const report = repo.report();
  assert.match(report, /\| iOS \| No Admin changes \|/);
  assert.match(report, /\| Android \| No Admin changes \|/);
});

test('flags Android prebuild helpers and the shared OTA workflow', (t) => {
  const repo = fixture(t);
  repo.commit({ '.github/scripts/expoAndroidGradleFixes.js': 'native helper' });
  const first = repo.report();
  assert.match(first, /\| Android \| Native review \|/);
  assert.match(first, /\| iOS \| No Admin changes \|/);
  const beforeHermes = repo.git('rev-parse', 'HEAD');
  repo.commit({ '.github/scripts/patch-hermes-gradle.mjs': 'Hermes helper' });
  const hermes = repo.report({ ADMIN_RELEASE_PREVIEW_BASE: beforeHermes });
  assert.match(hermes, /\| Android \| Native review \|/);
  assert.match(hermes, /\| iOS \| No Admin changes \|/);
  repo.commit({ '.github/workflows/admin-ota-gate.yml': 'release routing' });
  assert.match(repo.report(), /\| iOS \| Native review \|/);
});

test('report and existing-binary submission workflow edits do not imply a new native build', (t) => {
  const repo = fixture(t);
  repo.commit({
    '.github/workflows/admin-release-plan.yml': 'report workflow',
    '.github/workflows/ios-admin-catch-up.yml': 'submission workflow',
    '.github/workflows/ios-submit.yml': 'manual submission workflow',
  });
  const result = repo.report();
  assert.match(result, /\| iOS \| No Admin changes \|/);
  assert.match(result, /\| Android \| No Admin changes \|/);
});
