import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import {
  ADMIN_IOS_BUNDLE_ID,
  EAS_UPDATE_URL,
} from '../../apps/mobile-admin/config/eas-update-config.js';
import adminEasConfig from '../../apps/mobile-admin/eas.json' with { type: 'json' };
import { parseStoreBaseline, plan } from './admin-release-plan.mjs';

const fingerprintPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const platforms = new Map([
  ['ios', 'iOS'],
  ['android', 'Android'],
]);

function gitHead(revision) {
  return execFileSync('git', ['rev-parse', revision], {
    encoding: 'utf8',
  }).trim();
}

async function readManifest(response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/mixed;')) {
    const manifest = await response.json();
    if (manifest?.type || manifest?.directive) {
      throw new Error('Expo production returned an update directive.');
    }
    return manifest;
  }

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
  if (form.has('directive'))
    throw new Error('Expo production returned an update directive.');
  if (typeof manifest !== 'string') return null;
  return JSON.parse(manifest);
}

export async function isLiveStoreBuild(platform, { storeBuild, runtime }) {
  const build = /^(\d+\.\d+\.\d+) \(([1-9][0-9]*)\)$/.exec(storeBuild);
  if (!build) return false;
  const [, version, number] = build;
  // App Store lookup exposes the version only. The release workflows encode
  // the build number in the version patch to identify the exact public binary.
  if (!version.endsWith(`.${number}`) || !runtime.startsWith(`${version}-`))
    return false;
  const options = { redirect: 'error', signal: AbortSignal.timeout(10_000) };

  if (platform === 'ios') {
    // Nigeria is the production storefront this gate tracks. Another region
    // cannot confirm that this rollout reached the target storefront.
    const endpoint = new URL('https://itunes.apple.com/lookup');
    endpoint.search = new URLSearchParams({
      id: adminEasConfig.submit.production.ios.ascAppId,
      country: 'ng',
    });
    const response = await fetch(endpoint, options);
    if (!response.ok) return false;
    const { results } = await response.json();
    return results?.some(
      (app) => app.bundleId === ADMIN_IOS_BUNDLE_ID && app.version === version,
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

export async function checkCandidate(platform, candidate, storeValue) {
  const store = parseStoreBaseline(storeValue);
  if (
    !store ||
    typeof store.fingerprint !== 'string' ||
    !fingerprintPattern.test(store.fingerprint)
  ) {
    return {
      reason: 'The public store build has no recorded Expo fingerprint.',
    };
  }
  if (!platforms.has(platform) || candidate !== gitHead('HEAD')) {
    return { reason: 'The checkout does not match the release candidate.' };
  }
  if (
    plan({ platform: platforms.get(platform), candidate, storeValue })
      .status !== 'OTA candidate'
  ) {
    return {
      reason:
        'The cumulative changes from the store build require native review.',
    };
  }
  if (!(await isLiveStoreBuild(platform, store))) {
    return {
      reason:
        'The recorded build could not be confirmed as the current public store build.',
    };
  }
  const [, version, number] = /^(\d+\.\d+\.\d+) \(([1-9][0-9]*)\)$/.exec(
    store.storeBuild,
  );
  return { version, number, runtime: store.runtime };
}

export async function getProductionManifest(platform, runtime) {
  const response = await fetch(EAS_UPDATE_URL, {
    headers: {
      accept: 'multipart/mixed, application/expo+json, application/json',
      'expo-channel-name': 'production',
      'expo-platform': platform,
      'expo-protocol-version': '1',
      'expo-runtime-version': runtime,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 204) return null;
  if (!response.ok)
    throw new Error('Expo production manifest could not be checked.');
  return readManifest(response);
}

if (import.meta.main) {
  let result;
  try {
    result =
      process.env.ADMIN_HAS_PUBLISH_TOKEN === 'true'
        ? await checkCandidate(
            process.argv[2],
            process.env.ADMIN_RELEASE_CANDIDATE,
            process.env.ADMIN_STORE_BASELINE,
          )
        : { reason: 'The Expo CI publishing token is missing.' };
  } catch {
    result = { reason: 'The release evidence could not be verified.' };
  }
  const summary = result.reason
    ? `Native build required. ${result.reason}`
    : 'Store baseline verified. Checking the candidate fingerprint before exporting the OTA.';
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  if (process.env.GITHUB_OUTPUT) {
    const outputs = result.reason
      ? 'eligible=false\n'
      : `eligible=true\nversion=${result.version}\nbuild_number=${result.number}\nruntime=${result.runtime}\n`;
    appendFileSync(process.env.GITHUB_OUTPUT, outputs);
  }
  process.stdout.write(summary + '\n');
}
