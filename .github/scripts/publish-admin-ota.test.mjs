import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hashPublicExpoExtra } from './admin-ota-manifest.mjs';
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
const store = { runtime, fingerprint, storeBuild: '2.0.639 (639)' };
const publicExtra = { posthogHost: 'https://example.invalid' };
const launchHash = 'RcN2VXWfe0HcuLKZHCX-GLFW_jecmwlDy98saHM-qLg';
const assetHash = '61g6Aw7JYkn2euuqg4qm0206RZ8GQTcAeQHMuGlAMEE';
const artifact = {
  launchHash,
  assetHashes: [assetHash],
  publicExtraHash: hashPublicExpoExtra(publicExtra),
};
const matchingManifest = {
  id,
  runtimeVersion: runtime,
  launchAsset: { hash: launchHash },
  assets: [{ hash: assetHash }],
  extra: { expoClient: { extra: publicExtra } },
};
const receipt = [
  { id, runtimeVersion: runtime, platform: 'ios', gitCommitHash: candidate },
];

test('does not pass the source verification tokens to the EAS child', () => {
  const environment = {
    GH_TOKEN: 'fixture-gh-token',
    GITHUB_TOKEN: 'fixture-github-token',
    ACTIONS_RUNTIME_TOKEN: 'fixture-actions-runtime-token',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-oidc-token',
    EXPO_TOKEN: 'fixture-expo-token',
    PATH: '/usr/bin',
    EXPO_PUBLIC_WEB_API_URL: 'https://example.invalid',
  };
  const eas = easPublishEnvironment(environment);
  assert.equal(Object.hasOwn(eas, 'GH_TOKEN'), false);
  assert.equal(Object.hasOwn(eas, 'GITHUB_TOKEN'), false);
  assert.equal(Object.hasOwn(eas, 'ACTIONS_RUNTIME_TOKEN'), false);
  assert.equal(Object.hasOwn(eas, 'ACTIONS_ID_TOKEN_REQUEST_TOKEN'), false);
  assert.equal(eas.PATH, environment.PATH);
  assert.equal(eas.EXPO_PUBLIC_WEB_API_URL, environment.EXPO_PUBLIC_WEB_API_URL);
  assert.equal(eas.EXPO_TOKEN, environment.EXPO_TOKEN);
  assert.equal(environment.GH_TOKEN, 'fixture-gh-token');
});

test('only the candidate fingerprint in the existing store runtime can proceed to export', () => {
  const capture = { ...store, sha: candidate, platform: 'ios' };
  assert.equal(matchesFingerprint(store, capture, candidate, 'ios'), true);
  for (const changed of [
    { sha: 'c'.repeat(40) },
    { runtime: '2.0.640-sdk58-rn0880' },
    { storeBuild: '2.0.640 (640)' },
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
  writeFileSync(
    join(dir, 'metadata.json'),
    JSON.stringify(metadata('bundle.hbc')),
  );
  assert.deepEqual(readExport(dir, 'ios'), {
    launchHash,
    assetHashes: [assetHash],
  });
  assert.throws(() => readExport(dir, 'android'));
  const withoutAssets = metadata('bundle.hbc');
  delete withoutAssets.fileMetadata.ios.assets;
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify(withoutAssets));
  assert.deepEqual(readExport(dir, 'ios'), {
    launchHash,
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

test('checks current eligibility after determining that the live export matches', async () => {
  let matched = false;
  const result = release({
    getManifest: async () => ({
      ...matchingManifest,
      get launchAsset() {
        matched = true;
        return matchingManifest.launchAsset;
      },
    }),
    stillEligible: async () => {
      assert.equal(matched, true);
      return false;
    },
  });
  assert.equal(await result.result, false);
  assert.deepEqual(result.calls, []);
});

test('does not reuse an identical bundle with differing live Expo config', async () => {
  const old = { ...matchingManifest, extra: { expoClient: { extra: { posthogHost: 'https://other.invalid' } } } };
  const manifests = [old, matchingManifest];
  const result = release({ getManifest: async () => manifests.shift() });
  assert.equal(await result.result, true);
  assert.deepEqual(result.calls, ['publish']);
});

test('does not confuse repeated manifest asset entries with the exported list', async () => {
  const duplicate = {
    ...matchingManifest,
    assets: [{ hash: assetHash }, { hash: assetHash }],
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
      extra: { expoClient: { extra: publicExtra, plugins: [plugin] } },
    };
    const manifests = [legacy, matchingManifest];
    const result = release({ getManifest: async () => manifests.shift() });
    assert.equal(await result.result, true);
    assert.deepEqual(result.calls, ['publish']);
  }
});

test('refuses the native SDK token anywhere in public manifest metadata', async () => {
  const nativeToken = 'fixture-sdk-"value"';
  const legacy = {
    ...matchingManifest,
    extra: { ...matchingManifest.extra, integration: { config: [nativeToken] } },
  };
  const manifests = [legacy, matchingManifest];
  const result = release({
    getManifest: async () => manifests.shift(),
    nativeToken,
  });
  assert.equal(await result.result, true);
  assert.deepEqual(result.calls, ['publish']);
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

test('a production directive arriving during confirmation aborts the poll', async () => {
  const directive = Object.assign(new Error('Expo directive'), {
    code: 'EXPO_UPDATE_DIRECTIVE',
  });
  let requests = 0;
  const result = release({
    getManifest: async () => {
      requests++;
      if (requests === 1) return null;
      if (requests === 2) throw directive;
      return matchingManifest;
    },
  });
  await assert.rejects(result.result, directive);
  assert.equal(requests, 2);
});
