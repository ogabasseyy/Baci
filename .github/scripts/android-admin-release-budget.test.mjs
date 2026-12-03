import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const workflow = readFileSync(
  new URL('../workflows/android-release.yml', import.meta.url),
  'utf8',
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
  assert.match(workflow, /-PreactNativeArchitectures=armeabi-v7a,arm64-v8a/);
  assert.match(workflow, /runs-on: baci-private-ci/);
});

test('passes GITHUB_TOKEN to superseded main release guards', () => {
  const earlyGuard =
    workflow
      .split('      - name: Refuse superseded main release before build')[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(earlyGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);

  const uploadGuard =
    workflow
      .split(
        '      - name: Guard Google Play upload against stale main builds',
      )[1]
      ?.split(/\n {6}- /)[0] ?? '';
  assert.match(uploadGuard, /android-storefront-release\.sh" upload-guard/);
  assert.match(uploadGuard, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
});
