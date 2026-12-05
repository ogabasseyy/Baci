import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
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
  function run({
    storeReceipt = store,
    token = true,
    liveBuild = 639,
    platform = 'ios',
    candidate = git('rev-parse', 'HEAD'),
  } = {}) {
    const output = join(cwd, '.git', 'output');
    writeFileSync(output, '');
    const mock = join(cwd, '.git', 'fetch.mjs');
    writeFileSync(
      mock,
      `
      globalThis.fetch = async (url) => {
        const endpoint = new URL(url);
        if (endpoint.hostname === 'itunes.apple.com') {
          if (endpoint.pathname !== '/lookup' || endpoint.searchParams.get('id') !== '6757810806' || endpoint.searchParams.get('country') !== 'ng') {
            throw new Error('Unexpected App Store Connect listing');
          }
          return Response.json({ results: [{ bundleId: 'com.ogabassey.baci', version: '2.0.' + ${liveBuild} }] });
        }
        if (endpoint.pathname === '/rest/v1/mobile_release_gate' &&
            endpoint.searchParams.get('app') === 'eq.admin' &&
            endpoint.searchParams.get('platform') === 'eq.android') {
          return Response.json([{ latest_live_build: ${liveBuild}, source: 'google_play_live_track_cron' }]);
        }
        throw new Error('Unexpected store lookup');
      };
    `,
    );
    execFileSync(process.execPath, ['--import', mock, gateScript, platform], {
      cwd,
      env: {
        ...process.env,
        ADMIN_HAS_PUBLISH_TOKEN: String(token),
        ADMIN_RELEASE_CANDIDATE: candidate,
        ADMIN_SUPABASE_URL: 'https://fixture.supabase.co',
        ADMIN_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
        ADMIN_STORE_BASELINE: JSON.stringify(storeReceipt),
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return readFileSync(output, 'utf8');
  }

  return { commit, cwd, git, run, store };
}

test('prepares an automatic OTA for either platform using the current public runtime', (t) => {
  const repo = fixture(t);
  for (const platform of ['ios', 'android']) {
    assert.equal(
      repo.run({ platform }),
      `eligible=true\nversion=2.0.639\nbuild_number=639\nruntime=${runtime}\n`,
    );
  }
});

test('keeps the native path for missing config, stale store builds, and unverified source', (t) => {
  const repo = fixture(t);
  for (const options of [
    { token: false },
    { storeReceipt: { ...repo.store, fingerprint: undefined } },
    { storeReceipt: { ...repo.store, sha: 'b'.repeat(40) } },
    { storeReceipt: { ...repo.store, runtime: '2.0.627-sdk58-rn0880' } },
    { storeReceipt: { ...repo.store, storeBuild: '2.0.639 (640)' } },
    { candidate: 'b'.repeat(40) },
    { liveBuild: 640, platform: 'ios' },
    { liveBuild: 640, platform: 'android' },
  ])
    assert.equal(repo.run(options), 'eligible=false\n');
});

test('keeps the native path when the cumulative diff contains native inputs', (t) => {
  const repo = fixture(t);
  writeFileSync(join(repo.cwd, 'pnpm-lock.yaml'), 'native dependency change');
  repo.commit();
  assert.equal(repo.run(), 'eligible=false\n');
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
      'pnpm-lock.yaml',
      ...platformInputs,
    ]) {
      assert.ok(paths.includes(expected), `${workflow} must watch ${expected}`);
    }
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
  const tiktokToken = 'synthetic-native-tiktok-token';
  const tokenHash = createHash('sha256').update(tiktokToken).digest('hex');
  writeFileSync(
    join(fingerprintModule, 'index.js'),
    `
    exports.createProjectHashAsync = async (root, { platforms, extraSources }) => {
      if (root !== process.cwd() || platforms.length !== 1) throw new Error('Unexpected fingerprint inputs');
      if (extraSources[0]?.id !== 'admin-' + platforms[0] + '-tiktok-sdk-token' || extraSources[0]?.contents !== '${tokenHash}') {
        throw new Error('Expected a hash of the supplied platform token');
      }
      return '${fingerprint}';
    };
  `,
  );

  const script = fileURLToPath(
    new URL('./record-admin-native-fingerprint.mjs', import.meta.url),
  );
  const output = join(repo.cwd, '.git', 'fingerprint.json');
  const record = (platform, buildNumber) =>
    execFileSync(process.execPath, [script, platform, output], {
      cwd: app,
      env: {
        ...process.env,
        APP_VERSION: '2.0.639',
        ANDROID_VERSION_CODE: buildNumber,
        IOS_APP_VERSION: '2.0.639',
        IOS_BUILD_NUMBER: buildNumber,
        ADMIN_TIKTOK_APP_ID: 'fixture-native-id',
        ADMIN_TIKTOK_APP_SECRET: tiktokToken,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  assert.throws(() => record('ios', '640'), /version patch.*build number/i);
  for (const platform of ['ios', 'android']) {
    record(platform, '639');
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
      sha: repo.git('rev-parse', 'HEAD'),
      tree: repo.git('rev-parse', 'HEAD^{tree}'),
      platform,
      runtime,
      storeBuild: '2.0.639 (639)',
      fingerprint,
    });
  }
});
