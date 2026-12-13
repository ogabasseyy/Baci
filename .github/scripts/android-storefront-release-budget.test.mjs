import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const workflow = readFileSync(
  new URL('../workflows/android-storefront-release.yml', import.meta.url),
  'utf8',
);
function readBudgets(contents) {
  const releaseJob =
    contents
      .split(/^ {2}build-and-deploy:\s*$/m)[1]
      ?.split(/^ {2}[\w-]+:\s*$/m)[0] ?? '';
  const jobBudget = Number(
    releaseJob.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1],
  );
  const buildStep = releaseJob
    .split('      - name: Build Android App Bundle (storefront)')[1]
    ?.split(/\n {6}- /)[0];
  const buildBudget = Number(
    buildStep?.match(/^ {8}timeout-minutes: (\d+)$/m)?.[1],
  );
  return { jobBudget, buildBudget };
}

const { jobBudget, buildBudget } = readBudgets(workflow);

test('ignores timeout budgets in unrelated jobs before and after the release job', () => {
  const withOtherJobs = `${workflow.replace(
    '  build-and-deploy:',
    '  lint:\n    timeout-minutes: 5\n  build-and-deploy:',
  )}\n  after-release:\n    timeout-minutes: 7\n`;
  assert.deepEqual(readBudgets(withOtherJobs), readBudgets(workflow));
});

test('does not borrow a build timeout from a different job', () => {
  const fixture =
    'jobs:\n  build-and-deploy:\n    timeout-minutes: 240\n  other:\n      - name: Build Android App Bundle (storefront)\n        timeout-minutes: 210\n';
  assert.ok(Number.isNaN(readBudgets(fixture).buildBudget));
});

test('does not borrow a timeout from an unnamed following step', () => {
  const fixture = workflow
    .replace(`        timeout-minutes: ${buildBudget}\n`, '')
    .replace(
      '      - name: Upload AAB artifact',
      '      - uses: actions/fixture@v1\n        timeout-minutes: 210\n      - name: Upload AAB artifact',
    );
  assert.ok(Number.isNaN(readBudgets(fixture).buildBudget));
});

test('cold native compilation and app packaging have independent budgets', () => {
  const nativeStep =
    workflow
      .split('      - name: Compile patched React Native and Hermes')[1]
      ?.split(/\n {6}- /)[0] ?? '';
  const nativeBudget = Number(
    nativeStep.match(/^ {8}timeout-minutes: (\d+)$/m)?.[1],
  );
  assert.equal(nativeBudget, 360);
  assert.ok(buildBudget >= 180 && buildBudget <= 360);
  assert.ok(jobBudget >= nativeBudget + buildBudget + 30);
  assert.ok(
    workflow.indexOf('      - name: Compile patched React Native and Hermes') <
      workflow.indexOf('      - name: Decode keystore'),
  );
  assert.match(nativeStep, /android-storefront-release\.sh" build-native/);
  assert.doesNotMatch(nativeStep, /KEYSTORE|KEY_PASSWORD|SENTRY_AUTH_TOKEN/);
  assert.match(workflow, /runs-on: baci-android/);
});

test('configures runner-owned Gradle storage and disables network Gradle cache on baci-android', () => {
  const privateHome = workflow.indexOf(
    '      - name: Configure dedicated Gradle home',
  );
  const setupGradle = workflow.indexOf('      - name: Setup Gradle');
  assert.ok(privateHome >= 0 && privateHome < setupGradle);
  assert.match(
    workflow,
    /android-storefront-release\.sh" configure-gradle-home/,
  );
  const setupGradleBlock =
    workflow.split('      - name: Setup Gradle')[1]?.split(/\n {6}- /)[0] ?? '';
  assert.match(setupGradleBlock, /cache-disabled:\s*true/);
  assert.doesNotMatch(setupGradleBlock, /cache-provider:\s*basic/);
});

test('both storefront superseded-build guards match main push trigger paths', () => {
  const push = workflow.split('  push:\n')[1].split('    tags:\n')[0];
  const triggerPaths = [...push.matchAll(/^      - '([^']+)'$/gm)].map(
    ([, path]) => path.replace(/\/\*\*$/, ''),
  );
  const guard = readFileSync(
    new URL('./refuse-superseded-storefront-android-build.sh', import.meta.url),
    'utf8',
  );
  const inputs = guard.match(/storefront_release_inputs=\(\n([\s\S]+?)\n\)/)?.[1];
  assert.ok(inputs);
  assert.deepEqual(inputs.trim().split(/\s+/).sort(), triggerPaths.sort());

  const earlyGuard =
    workflow
      .split('      - name: Refuse superseded main release before build')[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(earlyGuard, /refuse-superseded-storefront-android-build\.sh build/);
  assert.match(earlyGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);

  const uploadGuard =
    workflow
      .split(
        '      - name: Guard Google Play upload against stale main builds',
      )[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(uploadGuard, /refuse-superseded-storefront-android-build\.sh upload/);
  assert.match(uploadGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
});

test('web-only pushes keep Storefront Android builds eligible, while storefront changes block both checks', (t) => {
  const guardPath = fileURLToPath(
    new URL('./refuse-superseded-storefront-android-build.sh', import.meta.url),
  );
  const root = mkdtempSync(join(tmpdir(), 'baci-storefront-android-release-'));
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
  commit('apps/mobile-storefront/app/index.tsx', 'original');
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
  commit('apps/web/src/checkout.ts', 'web only');
  verify('build', 0, '');
  verify('upload', 0, 'allow_upload=true');
  commit('apps/mobile-storefront/app/index.tsx', 'new storefront release');
  verify('build', 1, '');
  verify('upload', 0, 'allow_upload=false');
});
