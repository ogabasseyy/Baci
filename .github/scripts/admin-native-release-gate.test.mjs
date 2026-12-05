import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateExpression } from './review-first-ci/expression.mjs';

const gateScript = fileURLToPath(
  new URL('./admin-native-release-gate.mjs', import.meta.url),
);
const fingerprint = 'a'.repeat(40);
const updateId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const launchAssetHash = 'x'.repeat(43);
const runtime = '2.0.639-sdk58-rn0880';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'admin-native-release-gate-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = () => {
    git('add', '.');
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
  };
  git('init', '-b', 'main');
  const source = join(cwd, 'apps/mobile-admin/components/Shipping.tsx');
  mkdirSync(join(cwd, 'apps/mobile-admin/components'), { recursive: true });
  writeFileSync(source, 'export const Shipping = 1;');
  const baseline = commit();
  writeFileSync(source, 'export const Shipping = 2;');
  commit();

  const store = {
    sha: baseline,
    fingerprint,
    runtime,
    storeBuild: '2.0.639 (639)',
  };
  const ota = {
    tree: git('rev-parse', 'HEAD^{tree}'),
    fingerprint,
    runtime,
    updateId,
    storeSha: baseline,
    launchAssetHash,
  };

  function run({
    storeReceipt = store,
    otaReceipt = ota,
    manifest = {
      id: updateId,
      runtimeVersion: runtime,
      launchAsset: { hash: launchAssetHash },
    },
    multipart = false,
    liveBuild = 639,
    failedFetch = false,
    platform = 'ios',
  } = {}) {
    const output = join(cwd, '.git', 'output');
    const fetchLog = join(cwd, '.git', 'fetch');
    rmSync(fetchLog, { force: true });
    writeFileSync(output, '');
    const mock = join(cwd, '.git', 'fetch.mjs');
    writeFileSync(
      mock,
      `
      import { writeFileSync } from 'node:fs';
      globalThis.fetch = async (url, options) => {
        const endpoint = new URL(url);
        if (endpoint.hostname === 'itunes.apple.com') {
          return Response.json({ results: [{ bundleId: 'com.ogabassey.baci', version: '2.0.' + ${liveBuild} }] });
        }
        if (endpoint.pathname === '/rest/v1/mobile_release_gate') {
          if (endpoint.searchParams.get('app') !== 'eq.admin' || endpoint.searchParams.get('platform') !== 'eq.android') throw new Error('Unexpected scope');
          return Response.json([{ latest_live_build: ${liveBuild}, source: 'google_play_live_track_cron' }]);
        }
        writeFileSync(${JSON.stringify(fetchLog)}, JSON.stringify({ url, headers: options.headers }));
        if (${failedFetch}) throw new Error('offline');
        const manifest = ${JSON.stringify(manifest)};
        if (${multipart}) {
          const form = new FormData();
          form.set('manifest', JSON.stringify(manifest));
          const encoded = new Response(form);
          return new Response(encoded.body, { headers: {
            'content-type': encoded.headers.get('content-type').replace('multipart/form-data', 'multipart/mixed'),
          } });
        }
        return Response.json(manifest);
      };
    `,
    );
    execFileSync(process.execPath, ['--import', mock, gateScript, platform], {
      cwd,
      env: {
        ...process.env,
        ADMIN_RELEASE_CANDIDATE: git('rev-parse', 'HEAD'),
        ADMIN_SUPABASE_URL: 'https://fixture.supabase.co',
        ADMIN_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
        ADMIN_STORE_BASELINE: JSON.stringify(storeReceipt),
        ADMIN_OTA_RECEIPT: JSON.stringify(otaReceipt),
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return {
      skipped: readFileSync(output, 'utf8').includes('skip_native=true'),
      request: existsSync(fetchLog)
        ? JSON.parse(readFileSync(fetchLog, 'utf8'))
        : null,
    };
  }

  return { commit, cwd, ota, run, store };
}

test('skips only with matching compatibility and a live production OTA for that platform', (t) => {
  const repo = fixture(t);
  for (const platform of ['ios', 'android']) {
    const result = repo.run({ platform, multipart: platform === 'ios' });
    assert.equal(result.skipped, true);
    assert.equal(result.request.headers['expo-channel-name'], 'production');
    assert.equal(result.request.headers['expo-platform'], platform);
    assert.equal(result.request.headers['expo-runtime-version'], runtime);
    assert.match(result.request.url, /^https:\/\/u\.expo\.dev\//);
  }
});

test('uses native build for missing or mismatched fingerprints, runtime, tree, and store ancestry', (t) => {
  const repo = fixture(t);
  for (const overrides of [
    { storeReceipt: { ...repo.store, fingerprint: undefined } },
    { otaReceipt: { ...repo.ota, fingerprint: 'b'.repeat(40) } },
    { otaReceipt: { ...repo.ota, runtime: '2.0.640-sdk58-rn0880' } },
    { otaReceipt: { ...repo.ota, tree: 'b'.repeat(40) } },
    { otaReceipt: { ...repo.ota, storeSha: 'b'.repeat(40) } },
    { storeReceipt: { ...repo.store, sha: 'b'.repeat(40) } },
  ]) {
    assert.deepEqual(repo.run(overrides), { skipped: false, request: null });
  }
});

test('uses native build when the current public store build differs', (t) => {
  const repo = fixture(t);
  for (const platform of ['ios', 'android']) {
    assert.deepEqual(repo.run({ platform, liveBuild: 640 }), {
      skipped: false,
      request: null,
    });
  }
  const older = '2.0.627-sdk58-rn0880';
  assert.deepEqual(
    repo.run({
      storeReceipt: { ...repo.store, runtime: older },
      otaReceipt: { ...repo.ota, runtime: older },
      manifest: {
        id: updateId,
        runtimeVersion: older,
        launchAsset: { hash: launchAssetHash },
      },
    }),
    { skipped: false, request: null },
  );
});

test('uses native build when Expo serves another manifest or the check is unavailable', (t) => {
  const repo = fixture(t);
  assert.equal(repo.run({ failedFetch: true }).skipped, false);
  assert.equal(
    repo.run({
      manifest: {
        id: updateId,
        runtimeVersion: runtime,
        launchAsset: { hash: 'y'.repeat(43) },
      },
    }).skipped,
    false,
  );
  assert.equal(
    repo.run({ manifest: { id: updateId, runtimeVersion: 'other' } }).skipped,
    false,
  );
  assert.equal(
    repo.run({ manifest: { id: 'other', runtimeVersion: runtime } }).skipped,
    false,
  );
});

test('never skips native inputs even when an operator supplies matching proof', (t) => {
  const repo = fixture(t);
  writeFileSync(join(repo.cwd, 'pnpm-lock.yaml'), 'native dependency change');
  repo.commit();
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
    cwd: repo.cwd,
    encoding: 'utf8',
  }).trim();
  assert.deepEqual(repo.run({ otaReceipt: { ...repo.ota, tree } }), {
    skipped: false,
    request: null,
  });
});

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
  }
});

test('records the Expo hash, release runtime, and exact source for a native build', (t) => {
  const repo = fixture(t);
  const app = join(repo.cwd, 'apps/mobile-admin');
  const fingerprintModule = join(
    app,
    'node_modules/expo/node_modules/@expo/fingerprint',
  );
  mkdirSync(fingerprintModule, { recursive: true });
  mkdirSync(join(app, 'config'));
  writeFileSync(
    join(app, 'config/eas-update-config.js'),
    `
    exports.buildEasUpdateConfig = (env) => ({
      runtimeVersion: env.IOS_APP_VERSION + '-sdk58-rn0880',
      updates: { requestHeaders: { 'expo-channel-name': 'production' } },
    });
  `,
  );
  writeFileSync(
    join(app, 'config/resolve-app-versions.js'),
    'exports.resolveAppVersion = (env) => env.IOS_APP_VERSION;',
  );
  writeFileSync(join(app, 'node_modules/expo/package.json'), '{"name":"expo"}');
  writeFileSync(
    join(fingerprintModule, 'index.js'),
    `
    exports.createProjectHashAsync = async (root, { platforms }) => {
      if (root !== process.cwd() || platforms.join(',') !== 'ios') throw new Error('Unexpected fingerprint inputs');
      return '${fingerprint}';
    };
  `,
  );

  const script = fileURLToPath(
    new URL('./record-admin-native-fingerprint.mjs', import.meta.url),
  );
  const output = join(repo.cwd, '.git', 'fingerprint.json');
  execFileSync(process.execPath, [script, 'ios', output], {
    cwd: app,
    env: {
      ...process.env,
      IOS_APP_VERSION: '2.0.639',
      IOS_BUILD_NUMBER: '639',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    sha: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: app,
      encoding: 'utf8',
    }).trim(),
    tree: repo.ota.tree,
    platform: 'ios',
    runtime,
    storeBuild: '2.0.639 (639)',
    fingerprint,
  });
});
