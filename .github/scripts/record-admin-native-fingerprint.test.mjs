import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

const script = fileURLToPath(
  new URL('./record-admin-native-fingerprint.mjs', import.meta.url),
);
const fingerprint = 'a'.repeat(40);
const token = 'synthetic-native-tiktok-token';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'admin-native-fingerprint-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'fixture');

  const module = join(cwd, 'node_modules/expo/node_modules/@expo/fingerprint');
  mkdirSync(module, { recursive: true });
  mkdirSync(join(cwd, 'config'));
  writeFileSync(join(cwd, 'node_modules/expo/package.json'), '{"name":"expo"}');
  writeFileSync(join(cwd, 'config/resolve-app-versions.js'), `
    exports.resolveAppVersion = (env) => env.APP_VERSION;
    exports.storeVersionMatchesBuildNumber = (version, number) => version.endsWith('.' + number);
  `);
  writeFileSync(join(cwd, 'config/eas-update-config.js'), `
    exports.buildEasUpdateConfig = (env) => ({
      runtimeVersion: env.APP_VERSION + '-sdk58-rn0880',
      updates: { requestHeaders: { 'expo-channel-name': env.EXPO_UPDATE_CHANNEL } },
    });
  `);
  writeFileSync(join(module, 'index.js'), `
    exports.createProjectHashAsync = async (root, { platforms, extraSources }) => {
      if (process.env.FIXTURE_SDK_ERROR) throw new Error('Fixture SDK failure');
      if (root !== process.cwd() || platforms.length !== 1) throw new Error('Unexpected fingerprint inputs');
      if (extraSources[0]?.id !== 'admin-' + platforms[0] + '-tiktok-sdk-token' ||
          extraSources[0]?.contents !== '${createHash('sha256').update(token).digest('hex')}') {
        throw new Error('Expected a hash of the supplied platform token');
      }
      return process.env.FIXTURE_HASH ?? '${fingerprint}';
    };
  `);

  const output = join(cwd, '.git', 'fingerprint.json');
  function capture(platform, env = {}, directory = cwd) {
    return spawnSync(process.execPath, [script, platform, output], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        APP_VERSION: '2.0.639',
        ANDROID_VERSION_CODE: '639',
        IOS_BUILD_NUMBER: '639',
        EXPO_UPDATE_CHANNEL: 'production',
        ADMIN_TIKTOK_APP_ID: 'fixture-native-id',
        ADMIN_TIKTOK_APP_SECRET: token,
        ...env,
      },
    });
  }
  return { capture, cwd, git, output };
}

test('records the Expo hash, runtime and exact source on either platform', (t) => {
  const { capture, git, output } = fixture(t);
  for (const platform of ['ios', 'android']) {
    const result = capture(platform);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
      sha: git('rev-parse', 'HEAD'),
      tree: git('rev-parse', 'HEAD^{tree}'),
      platform,
      runtime: '2.0.639-sdk58-rn0880',
      storeBuild: '2.0.639 (639)',
      fingerprint,
    });
  }
});

test('leaves no artifact and reports distinct safe errors for invalid native captures', (t) => {
  const { capture, cwd, output } = fixture(t);
  const cases = [
    ['web', {}, 1, /expected a platform/i],
    ['ios', { IOS_BUILD_NUMBER: '' }, 2, /release build number/i],
    ['ios', { EXPO_UPDATE_CHANNEL: 'preview' }, 2, /production runtime/i],
    ['ios', { IOS_BUILD_NUMBER: '640' }, 3, /version patch.*build number/i],
    ['ios', { FIXTURE_SDK_ERROR: '1' }, 4, /could not hash/i],
    ['ios', { FIXTURE_HASH: 'invalid' }, 5, /usable fingerprint/i],
  ];
  for (const [platform, env, code, message] of cases) {
    const result = capture(platform, env);
    assert.equal(result.status, code, result.stderr);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stderr, /Fixture SDK failure/);
    assert.equal(existsSync(output), false);
  }
  const wrongDirectory = capture('ios', {}, join(cwd, 'config'));
  assert.equal(wrongDirectory.status, 6);
  assert.match(wrongDirectory.stderr, /from apps\/mobile-admin/);
  assert.equal(existsSync(output), false);
});
