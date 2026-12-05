import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const runtime = '2.0.639-sdk58-rn0880';

test('rejects unknown commands and missing publish arguments before reading the export', () => {
  const script = fileURLToPath(new URL('./publish-admin-ota.mjs', import.meta.url));
  for (const args of [
    [],
    ['fingerprint', 'web', 'receipt.json'],
    ['publish', 'ios', 'receipt.json'],
  ]) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected fingerprint.*or publish/);
  }
});

test('the EAS config refuses a production publish if remote environment changes the target', async () => {
  const { buildEasUpdateConfig } = await import(
    '../../apps/mobile-admin/config/eas-update-config.js'
  );
  const env = {
    APP_VERSION: '2.0.639',
    EXPO_UPDATE_CHANNEL: 'production',
    BACI_ADMIN_OTA_EXPECTED_RUNTIME: runtime,
  };
  assert.equal(buildEasUpdateConfig(env).runtimeVersion, runtime);
  assert.throws(
    () => buildEasUpdateConfig({ ...env, APP_VERSION: '2.0.640' }),
    /target runtime/i,
  );
  assert.throws(
    () => buildEasUpdateConfig({ ...env, EXPO_UPDATE_CHANNEL: 'preview' }),
    /production/i,
  );
});

test('the production workflow gates publishing and native suppression on the verified path', () => {
  const workflow = readFileSync(
    new URL('../workflows/admin-ota-gate.yml', import.meta.url),
    'utf8',
  );
  assert.match(
    workflow,
    /if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'/,
  );
  assert.match(workflow, /if: needs.check.outputs.eligible == 'true'/);
  assert.match(workflow, /ADMIN_STORE_BASELINE: \x24\{\{ needs.check.outputs.baseline \}\}/);
  assert.match(
    workflow,
    /value: \x24\{\{ jobs.check.outputs.skip_native \|\| jobs.publish.outputs.skip_native \}\}/,
  );
  assert.match(
    workflow,
    /Publish and confirm Expo production delivery\n\s+if: steps.fingerprint.outputs.matches == 'true'/,
  );
  assert.equal(workflow.match(/^\s+EXPO_TOKEN:/gm)?.length, 1);
});

test('passes Node options through step environments rather than the blocked GitHub command', () => {
  for (const file of ['admin-ota-gate', 'ios-release']) {
    const workflow = readFileSync(
      new URL(`../workflows/${file}.yml`, import.meta.url),
      'utf8',
    );
    assert.doesNotMatch(workflow, /NODE_OPTIONS[^\n]*GITHUB_ENV/);
    assert.match(workflow, /NODE_OPTIONS: '--no-strip-types'/);
  }
});

test('remote EAS variables cannot override the configured production manifest environment', async () => {
  const { buildEasUpdateConfig, hashAdminOtaEnvironment } = await import(
    '../../apps/mobile-admin/config/eas-update-config.js'
  );
  const env = { EXPO_PUBLIC_SUPABASE_URL: 'https://example.invalid' };
  const production = {
    ...env,
    BACI_ADMIN_OTA_EXPECTED_ENV_HASH: hashAdminOtaEnvironment(env),
  };
  assert.doesNotThrow(() =>
    buildEasUpdateConfig({ ...production, EXPO_TOKEN: 'unused-by-app' }),
  );
  assert.throws(
    () =>
      buildEasUpdateConfig({
        ...production,
        EXPO_PUBLIC_SUPABASE_URL: 'https://elsewhere.invalid',
      }),
    /environment/i,
  );
});
