import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { parseStoreBaseline, plan } from './admin-release-plan.mjs';

const expoUpdates = 'https://u.expo.dev/4b258ae6-fc8a-4b3d-bcbe-dfb3402203c9';
const fingerprintPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const updateIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const assetHashPattern = /^[A-Za-z0-9_-]{43}$/;
const platforms = new Map([
  ['ios', 'iOS'],
  ['android', 'Android'],
]);

function gitHead(revision) {
  return execFileSync('git', ['rev-parse', revision], {
    encoding: 'utf8',
  }).trim();
}

function parseOtaReceipt(value) {
  try {
    const receipt = JSON.parse(value);
    if (
      typeof receipt?.updateId === 'string' &&
      updateIdPattern.test(receipt.updateId) &&
      typeof receipt.launchAssetHash === 'string' &&
      assetHashPattern.test(receipt.launchAssetHash)
    )
      return receipt;
  } catch {
    // Missing or invalid receipts leave the native release enabled.
  }
}

async function readManifest(response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/mixed;'))
    return response.json();

  // EAS uses multipart/mixed with form-data dispositions for the manifest
  // and directives. Reuse the platform parser and reject rollback directives.
  const form = await new Response(response.body, {
    headers: {
      'content-type': contentType.replace(
        /^multipart\/mixed/i,
        'multipart/form-data',
      ),
    },
  }).formData();
  const manifest = form.get('manifest');
  if (typeof manifest !== 'string' || form.has('directive')) return null;
  return JSON.parse(manifest);
}

async function isLiveStoreBuild(platform, { storeBuild, runtime }) {
  const build = /^(\d+\.\d+\.\d+) \(([1-9][0-9]*)\)$/.exec(storeBuild);
  if (!build) return false;
  const [, version, number] = build;
  if (!version.endsWith(`.${number}`) || !runtime.startsWith(`${version}-`))
    return false;
  const options = { redirect: 'error', signal: AbortSignal.timeout(10_000) };

  if (platform === 'ios') {
    const response = await fetch(
      'https://itunes.apple.com/lookup?id=6757810806&country=ng',
      options,
    );
    if (!response.ok) return false;
    const { results } = await response.json();
    return results?.some(
      (app) => app.bundleId === 'com.ogabassey.baci' && app.version === version,
    );
  }

  const { ADMIN_SUPABASE_URL: url, ADMIN_SUPABASE_ANON_KEY: key } = process.env;
  if (!url || !key) return false;
  // This is the same public, read-only Play reconciliation row used by the app.
  const endpoint = new URL('/rest/v1/mobile_release_gate', url);
  if (endpoint.protocol !== 'https:') return false;
  endpoint.search = new URLSearchParams({
    app: 'eq.admin',
    platform: 'eq.android',
    select: 'latest_live_build,source',
  });
  const response = await fetch(endpoint, {
    ...options,
    headers: { apikey: key },
  });
  if (!response.ok) return false;
  const [live] = await response.json();
  return (
    live?.latest_live_build === Number(number) &&
    ['google_play_live_track', 'google_play_live_track_cron'].includes(
      live.source,
    )
  );
}

async function check(platform) {
  const storeValue = process.env.ADMIN_STORE_BASELINE;
  const store = parseStoreBaseline(storeValue);
  const ota = parseOtaReceipt(process.env.ADMIN_OTA_RECEIPT);
  if (
    !store ||
    !ota ||
    typeof store.fingerprint !== 'string' ||
    !fingerprintPattern.test(store.fingerprint)
  ) {
    return 'Store fingerprint or production OTA receipt is missing.';
  }
  if (
    ota.storeSha !== store.sha ||
    ota.runtime !== store.runtime ||
    ota.fingerprint !== store.fingerprint
  ) {
    return 'OTA baseline, runtime, or Expo fingerprint differs from the store build.';
  }

  const candidate = gitHead('HEAD');
  if (
    candidate !== process.env.ADMIN_RELEASE_CANDIDATE ||
    ota.tree !== gitHead('HEAD^{tree}')
  ) {
    return 'OTA receipt does not match the candidate source tree.';
  }
  if (
    plan({ platform: platforms.get(platform), candidate, storeValue })
      .status !== 'OTA candidate'
  ) {
    return 'The cumulative changes from the store build require native review.';
  }

  if (!(await isLiveStoreBuild(platform, store))) {
    return 'The recorded build could not be confirmed as the current public store build.';
  }
  const response = await fetch(expoUpdates, {
    headers: {
      accept: 'multipart/mixed, application/expo+json, application/json',
      'expo-channel-name': 'production',
      'expo-platform': platform,
      'expo-protocol-version': '1',
      'expo-runtime-version': store.runtime,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    return 'Expo did not return a production update for the store runtime.';
  const manifest = await readManifest(response);
  if (
    manifest?.id !== ota.updateId ||
    manifest.runtimeVersion !== store.runtime ||
    manifest.launchAsset?.hash !== ota.launchAssetHash
  ) {
    return 'Expo production is serving a different update.';
  }
  return null;
}

const platform = process.argv[2];
if (!platforms.has(platform)) throw new Error('Expected ios or android.');
let reason;
try {
  reason = await check(platform);
} catch {
  reason = 'The release evidence could not be verified.';
}

const skip = reason === null;
const summary = skip
  ? 'Native build skipped. The matching OTA is available on Expo production.'
  : `Native build will run. ${reason}`;
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `skip_native=${skip}\n`);
process.stdout.write(summary + '\n');
