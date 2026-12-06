import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
import { isLiveStoreBuild } from './admin-native-release-gate.mjs';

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
    releaseRun: 123456,
  };
  const receiptDirectory = join(cwd, '.git', 'native-fingerprint');
  mkdirSync(receiptDirectory);
  function run({
    storeReceipt = store,
    artifactChanges = {},
    mode = 'verify',
    releaseRunChanges = {},
    verifiedRun = store.releaseRun,
    activeOta = false,
    token = true,
    liveBuild = 639,
    duplicatePlayRows = false,
    iosStoreCountry = '',
    platform = 'ios',
    candidate = git('rev-parse', 'HEAD'),
  } = {}) {
    writeFileSync(
      join(receiptDirectory, `admin-${platform}-fingerprint-${store.releaseRun}-1.json`),
      JSON.stringify({
        ...store,
        platform,
        tree: git('rev-parse', `${baseline}^{tree}`),
        ...artifactChanges,
      }),
    );
    const output = join(cwd, '.git', 'output');
    writeFileSync(output, '');
    const mock = join(cwd, '.git', 'fetch.mjs');
    writeFileSync(
      mock,
      `
      globalThis.fetch = async (url) => {
        const endpoint = new URL(url);
        if (endpoint.hostname === 'u.expo.dev') {
          return ${activeOta} ? Response.json({ id: 'fixture' }) : new Response(null, { status: 204 });
        }
        if (endpoint.pathname === '/repos/fixture/baci/actions/runs/${store.releaseRun}') {
          return Response.json(${JSON.stringify({
            id: store.releaseRun,
            path: `.github/workflows/${platform}-release.yml`,
            head_branch: 'main',
            head_sha: baseline,
            status: 'completed',
            conclusion: 'success',
            event: 'push',
            ...releaseRunChanges,
          })});
        }
        if (endpoint.hostname === 'itunes.apple.com') {
          if (endpoint.pathname !== '/lookup' || endpoint.searchParams.get('id') !== '6757810806' || endpoint.searchParams.get('country') !== '${(iosStoreCountry || 'ng').toLowerCase()}') {
            throw new Error('Unexpected App Store Connect listing');
          }
          return Response.json({ results: [{ bundleId: 'com.ogabassey.baci', version: '2.0.' + ${liveBuild} }] });
        }
        if (endpoint.pathname === '/rest/v1/mobile_release_gate' &&
            endpoint.searchParams.get('app') === 'eq.admin' &&
            endpoint.searchParams.get('platform') === 'eq.android') {
          if (endpoint.searchParams.get('limit') !== '2') throw new Error('Expected a bounded Play lookup');
          const item = { latest_live_build: ${liveBuild}, source: 'google_play_live_track_cron' };
          return Response.json(${duplicatePlayRows} ? [item, item] : [item]);
        }
        throw new Error('Unexpected store lookup');
      };
    `,
    );
    const args = mode === 'release-run' ? [mode, platform] : [platform];
    execFileSync(process.execPath, ['--import', mock, gateScript, ...args], {
      cwd,
      env: {
        ...process.env,
        ADMIN_HAS_PUBLISH_TOKEN: String(token),
        ADMIN_RELEASE_CANDIDATE: candidate,
        ADMIN_SUPABASE_URL: 'https://fixture.supabase.co',
        ADMIN_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
        ADMIN_IOS_STORE_COUNTRY: iosStoreCountry,
        ADMIN_STORE_BASELINE: JSON.stringify(storeReceipt),
        ADMIN_VERIFIED_RELEASE_RUN: String(verifiedRun),
        ADMIN_STORE_FINGERPRINT_DIR: receiptDirectory,
        GITHUB_API_URL: 'https://api.github.example',
        GITHUB_REPOSITORY: 'fixture/baci',
        GH_TOKEN: 'synthetic-github-token',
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
    const [eligible, version, build, runtimeOutput, baseline] = repo.run({ platform }).trim().split('\n');
    assert.deepEqual([eligible, version, build, runtimeOutput], [
      'eligible=true', 'version=2.0.639', 'build_number=639', `runtime=${runtime}`,
    ]);
    assert.deepEqual(JSON.parse(baseline.slice('baseline='.length)), repo.store);
  }
});

test('verifies the configured iOS rollout storefront', (t) => {
  const repo = fixture(t);
  assert.match(repo.run({ iosStoreCountry: 'GB' }), /^eligible=true\n/);
  assert.equal(repo.run({ iosStoreCountry: 'GB-us' }), 'eligible=false\n');
});

test('returns false when Apple has no matching public result', async (t) => {
  for (const listings of [{}, { results: [] }, { results: [{ bundleId: 'unrelated' }] }]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json(listings));
    assert.equal(await isLiveStoreBuild('ios', { storeBuild: '2.0.639 (639)', runtime }), false);
    t.mock.restoreAll();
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
    { duplicatePlayRows: true, platform: 'android' },
  ])
    assert.equal(repo.run(options), 'eligible=false\n');
});

test('keeps the native path when the cumulative diff contains native inputs', (t) => {
  const repo = fixture(t);
  writeFileSync(join(repo.cwd, 'pnpm-lock.yaml'), 'native dependency change');
  repo.commit();
  assert.equal(repo.run(), 'eligible=false\n');
});

test('skips a verified unchanged platform only when no OTA overrides the store build', (t) => {
  const repo = fixture(t);
  const unchanged = { candidate: repo.store.sha };
  repo.git('checkout', '--detach', repo.store.sha);
  assert.equal(repo.run(unchanged), 'eligible=false\nskip_native=true\n');
  assert.match(repo.run({ ...unchanged, activeOta: true }), /^eligible=true\n/);
  assert.equal(repo.run({ ...unchanged, liveBuild: 640 }), 'eligible=false\n');
});

test('keeps the native path when release artifacts do not substantiate the store variables', (t) => {
  const repo = fixture(t);
  for (const options of [
    { storeReceipt: { ...repo.store, releaseRun: undefined } },
    { verifiedRun: '' },
    { artifactChanges: { fingerprint: 'c'.repeat(40) } },
    { artifactChanges: { sha: 'c'.repeat(40) } },
    { artifactChanges: { tree: 'c'.repeat(40) } },
    { artifactChanges: { platform: 'android' } },
  ]) {
    assert.equal(repo.run(options), 'eligible=false\n');
  }
});

test('downloads artifacts only from a successful native release on main for the baseline SHA', (t) => {
  const repo = fixture(t);
  const mode = 'release-run';
  assert.equal(repo.run({ mode }), `release_run=${repo.store.releaseRun}\n`);
  for (const releaseRunChanges of [
    { path: '.github/workflows/unrelated.yml' },
    { head_branch: 'other-branch' },
    { head_sha: 'c'.repeat(40) },
    { conclusion: 'cancelled' },
    { event: 'workflow_dispatch' },
  ]) {
    assert.equal(repo.run({ mode, releaseRunChanges }), 'release_run=\n');
  }
});
