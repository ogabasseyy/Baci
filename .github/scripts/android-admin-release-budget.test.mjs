import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const workflow = readFileSync(
  new URL('../workflows/android-release.yml', import.meta.url),
  'utf8',
);
const gradleReleaseHelper = readFileSync(
  new URL('./android-gradle-release.sh', import.meta.url),
  'utf8',
);
const guardPath = fileURLToPath(
  new URL('./refuse-superseded-android-build.sh', import.meta.url),
);

test('admin release allows a cold React Native source build and upload to complete', () => {
  const job = workflow.match(
    /  build-and-deploy:\n([\s\S]*?)(?=\n  [a-z][\w-]*:\n|$)/,
  )?.[1];
  assert.ok(job, 'missing admin release job');
  const timeout = Number(job.match(/^    timeout-minutes: (\d+)$/m)?.[1]);
  assert.ok(
    timeout >= 600,
    `cold build needs a larger job budget; got ${timeout}`,
  );
});

test('configures runner-owned Gradle storage and persistent ccache before setup-gradle', () => {
  const gradleHome = workflow.indexOf(
    '      - name: Configure dedicated Gradle home',
  );
  const ccache = workflow.indexOf('      - name: Configure persistent ccache');
  const setupGradle = workflow.indexOf('      - name: Setup Gradle');
  assert.ok(gradleHome >= 0 && gradleHome < setupGradle);
  assert.ok(ccache > gradleHome && ccache < setupGradle);
  assert.match(
    workflow,
    /android-storefront-release\.sh" configure-gradle-home/,
  );
  assert.match(workflow, /android-storefront-release\.sh" configure-ccache/);
  assert.match(workflow, /android-storefront-release\.sh" fix-hermes/);
  assert.match(
    workflow,
    /android-gradle-release\.sh" app:bundleRelease/,
  );
  assert.match(gradleReleaseHelper, /android-ccache\.init\.gradle/);
  assert.match(gradleReleaseHelper, /-x lintVitalRelease/);
  assert.match(gradleReleaseHelper, /-x lintVitalAnalyzeRelease/);
  assert.match(gradleReleaseHelper, /-x lintVitalReportRelease/);
  assert.match(
    gradleReleaseHelper,
    /ANDROID_RELEASE_ABIS="\$\{ANDROID_RELEASE_ABIS:-armeabi-v7a,arm64-v8a\}"/,
  );
  assert.match(workflow, /runs-on: baci-android/);
  const setupGradleBlock =
    workflow.split('      - name: Setup Gradle')[1]?.split(/\n {6}- /)[0] ?? '';
  assert.match(setupGradleBlock, /cache-disabled:\s*true/);
  assert.doesNotMatch(setupGradleBlock, /cache-provider:\s*basic/);
});

test('passes GITHUB_TOKEN to superseded main release guards', () => {
  const earlyGuard =
    workflow
      .split('      - name: Refuse superseded main release before build')[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(earlyGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.match(earlyGuard, /refuse-superseded-android-build\.sh build/);

  const uploadGuard =
    workflow
      .split(
        '      - name: Guard Google Play upload against stale main builds',
      )[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(uploadGuard, /refuse-superseded-android-build\.sh upload/);
  assert.match(uploadGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
});

test('both Admin release checks cover every main push trigger', () => {
  const push = workflow.split('  push:\n')[1].split('    tags:\n')[0];
  const triggerPaths = [...push.matchAll(/^      - '([^']+)'$/gm)].map(
    ([, path]) => path.replace(/\/\*\*$/, ''),
  );
  const guard = readFileSync(guardPath, 'utf8');
  const inputs = guard.match(/release_inputs=\(\n([\s\S]+?)\n\)/)?.[1];
  assert.ok(inputs);
  assert.deepEqual(inputs.trim().split(/\s+/).sort(), triggerPaths.sort());
});

test('web-only pushes keep Admin builds eligible, while newer release changes block both checks', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baci-android-release-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const repository = join(root, 'repository');
  const checkout = join(root, 'checkout');
  const output = join(root, 'output');
  mkdirSync(repository);
  const gitOptions = {
    cwd: repository,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  const git = (...args) => execFileSync('git', args, gitOptions).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Release test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'uploadpack.allowFilter', 'true');
  const commit = (path, content) => {
    const file = join(repository, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    git('add', '--', path);
    git('commit', '-m', `Change ${path}`);
  };
  commit('apps/mobile-admin/app/index.tsx', 'original');
  const sha = git('rev-parse', 'HEAD');
  git('clone', '--depth=1', pathToFileURL(repository).href, checkout);

  function verify(mode, status, allowUpload) {
    writeFileSync(output, '');
    const result = spawnSync('bash', [guardPath, mode], {
      cwd: checkout,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_SHA: sha, GITHUB_OUTPUT: output, GITHUB_TOKEN: '' },
    });
    if (status === 0) assert.equal(result.status, 0, result.stderr);
    else assert.ok(result.status > 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8').trim(), allowUpload);
  }

  verify('build', 0, '');
  verify('upload', 0, 'allow_upload=true');
  commit('apps/web/src/quiz.ts', 'web only');
  verify('build', 0, '');
  verify('upload', 0, 'allow_upload=true');
  // A shallow runner has to fetch more history if the web branch was busy.
  const webTip = git('rev-parse', 'HEAD');
  const history = Array.from({ length: 64 }, (_, index) => {
    const parent = index === 0 ? `from ${webTip}\n` : '';
    return `commit refs/heads/main\ncommitter Release test <test@example.com> 1 +0000\ndata 8\nWeb work\n${parent}\n`;
  });
  execFileSync('git', ['fast-import', '--quiet'], {
    ...gitOptions,
    input: history.join(''),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  verify('upload', 0, 'allow_upload=true');
  commit('apps/mobile-admin/app/index.tsx', 'new Admin release');
  verify('build', 1, '');
  verify('upload', 0, 'allow_upload=false');
  commit('apps/mobile-admin/app/index.tsx', 'original');
  verify('upload', 0, 'allow_upload=false');
  git('branch', '-m', 'gone');
  verify('upload', 1, '');
});
