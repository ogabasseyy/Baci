import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  easPublishEnvironment,
  matchesFingerprint,
  readExport,
  releaseAdminOta,
} from './publish-admin-ota.mjs';

const candidate = 'a'.repeat(40);
const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const runtime = '2.0.639-sdk58-rn0880';
const fingerprint = 'b'.repeat(40);
const store = { runtime, fingerprint };
const artifact = { launchHash: 'bundle', assetHashes: ['asset'] };
const matchingManifest = {
  id,
  runtimeVersion: runtime,
  launchAsset: { hash: 'bundle' },
  assets: [{ hash: 'asset' }],
};
const receipt = [
  { id, runtimeVersion: runtime, platform: 'ios', gitCommitHash: candidate },
];

test('does not pass the source verification tokens to the EAS child', () => {
  const environment = {
    GH_TOKEN: 'fixture-gh-token',
    GITHUB_TOKEN: 'fixture-github-token',
    EXPO_TOKEN: 'fixture-expo-token',
  };
  const eas = easPublishEnvironment(environment);
  assert.equal(Object.hasOwn(eas, 'GH_TOKEN'), false);
  assert.equal(Object.hasOwn(eas, 'GITHUB_TOKEN'), false);
  assert.equal(eas.EXPO_TOKEN, environment.EXPO_TOKEN);
  assert.equal(environment.GH_TOKEN, 'fixture-gh-token');
});

test('only the candidate fingerprint in the existing store runtime can proceed to export', () => {
  const capture = { sha: candidate, platform: 'ios', runtime, fingerprint };
  assert.equal(matchesFingerprint(store, capture, candidate, 'ios'), true);
  for (const changed of [
    { sha: 'c'.repeat(40) },
    { runtime: '2.0.640-sdk58-rn0880' },
    { fingerprint: 'c'.repeat(40) },
    { platform: 'android' },
  ])
    assert.equal(
      matchesFingerprint(store, { ...capture, ...changed }, candidate, 'ios'),
      false,
    );
});

test('fingerprints the exact exported launch bundle and assets for the requested platform', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'admin-ota-export-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  writeFileSync(join(dir, 'bundle.hbc'), 'compiled bundle');
  writeFileSync(join(dir, 'image.png'), 'checked-in image');
  const metadata = (bundle) => ({
    version: 0,
    bundler: 'metro',
    fileMetadata: { ios: { bundle, assets: [{ path: 'image.png' }] } },
  });
  const digest = (value) =>
    createHash('sha256').update(value).digest('base64url');
  writeFileSync(
    join(dir, 'metadata.json'),
    JSON.stringify(metadata('bundle.hbc')),
  );
  assert.deepEqual(readExport(dir, 'ios'), {
    launchHash: digest('compiled bundle'),
    assetHashes: [digest('checked-in image')],
  });
  assert.throws(() => readExport(dir, 'android'));
  const withoutAssets = metadata('bundle.hbc');
  delete withoutAssets.fileMetadata.ios.assets;
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify(withoutAssets));
  assert.deepEqual(readExport(dir, 'ios'), {
    launchHash: digest('compiled bundle'),
    assetHashes: [],
  });
  withoutAssets.fileMetadata.ios.assets = 'malformed';
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify(withoutAssets));
  assert.throws(() => readExport(dir, 'ios'));
  writeFileSync(
    join(dir, 'metadata.json'),
    JSON.stringify(metadata('../bundle.hbc')),
  );
  assert.throws(() => readExport(dir, 'ios'));
});

function release(overrides = {}) {
  const calls = [];
  return {
    calls,
    result: releaseAdminOta({
      platform: 'ios',
      runtime,
      candidate,
      artifact,
      stillEligible: async () => true,
      getManifest: async () => null,
      publish: async () => {
        calls.push('publish');
        return receipt;
      },
      wait: async () => {},
      ...overrides,
    }),
  };
}

test('publishes once and confirms the returned update plus exact exported bytes in production', async () => {
  const answers = [
    null,
    { ...matchingManifest, id: 'other' },
    matchingManifest,
  ];
  const result = release({ getManifest: async () => answers.shift() });
  assert.equal(await result.result, true);
  assert.deepEqual(result.calls, ['publish']);
});

test('an already-live export does not publish again', async () => {
  const result = release({ getManifest: async () => matchingManifest });
  assert.equal(await result.result, true);
  assert.deepEqual(result.calls, []);
});

test('does not confuse repeated manifest asset entries with the exported list', async () => {
  const duplicate = {
    ...matchingManifest,
    assets: [{ hash: 'asset' }, { hash: 'asset' }],
  };
  const result = release({ getManifest: async () => duplicate });
  assert.equal(await result.result, false);
  assert.deepEqual(result.calls, ['publish']);
});

test('does not reuse matching bytes from any native plugin exposing an app secret', async () => {
  for (const plugin of [
    ['@baci/tiktok-business/plugin', { ios: { appSecret: 'fixture' } }],
    ['./plugins/with-admin-tiktok-business', { appSecret: 'fixture' }],
  ]) {
    const legacy = {
      ...matchingManifest,
      extra: { expoClient: { plugins: [plugin] } },
    };
    const manifests = [legacy, matchingManifest];
    const result = release({ getManifest: async () => manifests.shift() });
    assert.equal(await result.result, true);
    assert.deepEqual(result.calls, ['publish']);
  }
});

test('stale main or store baseline cannot publish', async () => {
  const result = release({ stillEligible: async () => false });
  assert.equal(await result.result, false);
  assert.deepEqual(result.calls, []);
});

test('a rejected publish, a mismatched receipt, or unconfirmed bytes cannot skip the native build', async () => {
  assert.equal(
    await release({
      publish: async () => {
        throw new Error('unknown publish state');
      },
    }).result,
    false,
  );
  const mismatched = [
    { ...receipt[0], platform: 'android' },
    { ...receipt[0], gitCommitHash: 'c'.repeat(40) },
    { ...receipt[0], runtimeVersion: 'different' },
  ];
  for (const received of mismatched) {
    assert.equal(
      await release({ publish: async () => [received] }).result,
      false,
    );
  }
  let requests = 0;
  const result = release({
    getManifest: async () =>
      requests++
        ? { ...matchingManifest, assets: [{ hash: 'another asset' }] }
        : null,
  });
  assert.equal(await result.result, false);
  assert.deepEqual(result.calls, ['publish']);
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
  assert.match(
    workflow,
    /value: \x24\{\{ jobs.publish.outputs.skip_native \}\}/,
  );
  assert.match(
    workflow,
    /Publish and confirm Expo production delivery\n\s+if: steps.fingerprint.outputs.matches == 'true'/,
  );
  assert.equal(workflow.match(/^\s+EXPO_TOKEN:/gm)?.length, 1);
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

test('a lost publish response can be reconciled by the exact live export without resubmitting', async () => {
  let requests = 0;
  let publishes = 0;
  const result = release({
    getManifest: async () => (requests++ === 0 ? null : matchingManifest),
    publish: async () => {
      publishes++;
      throw new Error('response lost');
    },
  });
  assert.equal(await result.result, true);
  assert.equal(publishes, 1);
});

test('production rollback directives stop OTA publication', async (t) => {
  const { getProductionManifest } = await import(
    './admin-native-release-gate.mjs'
  );
  const directive = {
    type: 'rollBackToEmbedded',
    parameters: { commitTime: '2026-12-05' },
  };
  const form = new FormData();
  form.append('directive', JSON.stringify(directive));
  const multipart = new Response(form);
  const responses = [
    Response.json(directive),
    new Response(multipart.body, {
      headers: {
        'content-type': multipart.headers
          .get('content-type')
          .replace('multipart/form-data', 'multipart/mixed'),
      },
    }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await assert.rejects(
    () => getProductionManifest('ios', runtime),
    /directive/,
  );
  await assert.rejects(
    () => getProductionManifest('ios', runtime),
    /directive/,
  );
});

test('a confirmed export cannot skip the native build if the candidate became stale', async () => {
  let freshnessChecks = 0;
  const answers = [null, matchingManifest];
  const verifiedUpdates = [];
  const result = release({
    getManifest: async () => answers.shift(),
    stillEligible: async () => ++freshnessChecks === 1,
    onVerified: (update) => verifiedUpdates.push(update),
  });
  assert.equal(await result.result, false);
  assert.deepEqual(result.calls, ['publish']);
  assert.deepEqual(verifiedUpdates, [id]);
});
