import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evaluateExpression } from './review-first-ci/expression.mjs';

test('only a successful gate can skip a main push; tag and manual builds are forced', () => {
  for (const [file, job] of [
    ['ios-release', 'build-and-submit'],
    ['android-release', 'build-and-deploy'],
  ]) {
    const workflow = readFileSync(
      new URL(`../workflows/${file}.yml`, import.meta.url),
      'utf8',
    );
    const marker = `  ${job}:\n`;
    const expression = workflow
      .split(marker)[1]
      ?.match(/if: \$\{\{ (.+) \}\}/)?.[1];
    assert.ok(expression, `missing gate condition on ${job}`);
    // Check representative inputs. This evaluator covers the Boolean branches
    // without simulating the hosted Actions job lifecycle.
    const runNative = (event, ref, success, skip) =>
      evaluateExpression(
        expression
          .replaceAll('always()', 'github.always')
          .replaceAll('cancelled()', 'github.cancelled'),
        {
          'github.always': true,
          'github.cancelled': false,
          'github.event_name': event,
          'github.ref': ref,
          'needs.ota-gate.result': success,
          'needs.ota-gate.outputs.skip_native': skip,
        },
      );
    assert.equal(
      runNative('push', 'refs/heads/main', 'success', 'true'),
      false,
    );
    assert.equal(runNative('push', 'refs/heads/main', 'failure', 'true'), true);
    assert.equal(
      runNative('push', 'refs/heads/main', 'success', 'false'),
      true,
    );
    assert.equal(
      runNative('push', 'refs/tags/v2-admin', 'success', 'true'),
      true,
    );
    assert.equal(
      runNative('workflow_dispatch', 'refs/heads/main', 'skipped', ''),
      true,
    );
    assert.match(
      workflow.split('\n  ota-gate:\n')[1].split('\n  build-and-')[0],
      new RegExp(`group: admin-production-ota-${file.split('-')[0]}\\n\\s+cancel-in-progress: true`),
    );
  }
});

test('release workflows start for Admin dependencies and platform prebuild inputs', () => {
  for (const [workflow, platformInputs] of [
    ['ios-release', ['.github/scripts/patch-ios-activesupport.rb']],
    [
      'android-release',
      [
        '.github/scripts/android-storefront-release.sh',
        '.github/scripts/expoAndroidGradleFixes.js',
        '.github/scripts/patch-hermes-gradle.mjs',
        '.github/actions/setup-pnpm-store/**',
        '.github/actions/pnpm-install-cached/**',
        '.github/scripts/pnpm-install-with-retry.sh',
      ],
    ],
  ]) {
    const yaml = readFileSync(
      new URL(`../workflows/${workflow}.yml`, import.meta.url),
      'utf8',
    );
    const push = yaml.split('  push:\n')[1].split('    tags:\n')[0];
    const paths = [...push.matchAll(/^      - '([^']+)'$/gm)].map(
      ([, path]) => path,
    );
    for (const expected of [
      'apps/mobile-admin/**',
      'packages/shared/**',
      'packages/tiktok-business/**',
      'patches/**',
      '.npmrc',
      '.nvmrc',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig.json',
      `.github/workflows/${workflow}.yml`,
      '.github/workflows/admin-ota-gate.yml',
      '.github/scripts/admin-native-release-gate.mjs',
      '.github/scripts/admin-ota-manifest.mjs',
      '.github/scripts/admin-release-plan.mjs',
      '.github/scripts/publish-admin-ota.mjs',
      '.github/scripts/record-admin-native-fingerprint.mjs',
      ...platformInputs,
    ]) {
      assert.ok(paths.includes(expected), `${workflow} must watch ${expected}`);
    }
  }
});

test('the iOS submission fence covers every main release trigger', () => {
  const yaml = readFileSync(new URL('../workflows/ios-release.yml', import.meta.url), 'utf8');
  const push = yaml.split('  push:\n')[1].split('    tags:\n')[0];
  const triggers = [...push.matchAll(/^      - '([^']+)'$/gm)].map(([, path]) =>
    path.replace(/\/\*\*$/, ''),
  );
  const fence = yaml.match(/ios_release_inputs=\(\n([\s\S]+?)\n\s+\)/)?.[1];
  assert.ok(fence, 'expected an explicit Git pathspec list for App Store submission');
  assert.deepEqual(fence.trim().split(/\s+/).sort(), triggers.sort());
  assert.match(yaml, /git diff --name-only[^\n]*-- "\$\{ios_release_inputs\[@\]\}"/);
});
