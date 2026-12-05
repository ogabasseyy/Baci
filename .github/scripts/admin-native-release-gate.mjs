import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_IOS_BUNDLE_ID,
  EAS_UPDATE_URL,
} from '../../apps/mobile-admin/config/eas-update-config.js';
import { storeVersionMatchesBuildNumber } from '../../apps/mobile-admin/config/resolve-app-versions.js';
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

async function verifyNativeReleaseRun(platform, store) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  if (
    !platforms.has(platform) ||
    typeof store?.fingerprint !== 'string' ||
    !fingerprintPattern.test(store.fingerprint) ||
    !Number.isSafeInteger(store?.releaseRun) ||
    store.releaseRun <= 0 ||
    !/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPOSITORY ?? '') ||
    !GH_TOKEN
  ) {
    return '';
  }

  const response = await fetch(
    `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${store.releaseRun}`,
    {
      headers: {
        authorization: `Bearer ${GH_TOKEN}`,
        accept: 'application/vnd.github+json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) return '';
  const run = await response.json();
  if (
    run.id !== store.releaseRun ||
    run.path !== `.github/workflows/${platform}-release.yml` ||
    run.head_branch !== 'main' ||
    run.head_sha !== store.sha ||
    run.status !== 'completed' ||
    run.conclusion !== 'success' ||
    run.event !== 'push'
  ) {
    return '';
  }
  return String(run.id);
}

function matchesNativeReleaseArtifact(platform, store) {
  const {
    ADMIN_VERIFIED_RELEASE_RUN: run,
    ADMIN_STORE_FINGERPRINT_DIR: dir,
  } = process.env;
  if (!run || run !== String(store.releaseRun) || !dir) return false;
  try {
    const name = new RegExp(
      `^admin-${platform}-fingerprint-${run}-[1-9][0-9]*\\.json$`,
    );
    const files = readdirSync(dir).filter((file) => name.test(file));
    if (files.length !== 1) return false;
    const receipt = JSON.parse(readFileSync(join(dir, files[0]), 'utf8'));
    return (
      receipt.platform === platform &&
      receipt.sha === store.sha &&
      receipt.tree === gitHead(`${store.sha}^{tree}`) &&
      receipt.runtime === store.runtime &&
      receipt.storeBuild === store.storeBuild &&
      receipt.fingerprint === store.fingerprint
    );
  } catch {
    return false;
  }
}

function updateDirectiveError() {
  const error = new Error('Expo production returned an update directive.');
  error.code = 'EXPO_UPDATE_DIRECTIVE';
  return error;
}

async function readManifest(response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/mixed;')) {
    const manifest = await response.json();
    if (manifest?.type || manifest?.directive) {
      throw updateDirectiveError();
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
  if (form.has('directive')) throw updateDirectiveError();
  if (typeof manifest !== 'string') return null;
  return JSON.parse(manifest);
}

export async function isLiveStoreBuild(platform, { storeBuild, runtime }) {
  const build = /^(\d+\.\d+\.\d+) \(([1-9][0-9]*)\)$/.exec(storeBuild);
  if (!build) return false;
  const [, version, number] = build;
  // App Store lookup exposes the version only. The release workflows encode
  // the build number in the version patch to identify the exact public binary.
  if (
    !storeVersionMatchesBuildNumber(version, number) ||
    !runtime.startsWith(`${version}-`)
  ) {
    return false;
  }
  const options = { redirect: 'error', signal: AbortSignal.timeout(10_000) };

  if (platform === 'ios') {
    const country = (process.env.ADMIN_IOS_STORE_COUNTRY || 'ng').toLowerCase();
    const appId = adminEasConfig.submit?.production?.ios?.ascAppId;
    if (
      typeof appId !== 'string' ||
      !/^[1-9][0-9]*$/.test(appId) ||
      !/^[a-z]{2}$/.test(country)
    ) {
      return false;
    }
    const endpoint = new URL('https://itunes.apple.com/lookup');
    endpoint.search = new URLSearchParams({ id: appId, country });
    const response = await fetch(endpoint, options);
    if (!response.ok) return false;
    const { results } = await response.json();
    return results?.some(
      (app) => app.bundleId === ADMIN_IOS_BUNDLE_ID && app.version === version,
    );
  }

  const { ADMIN_SUPABASE_URL: url, ADMIN_SUPABASE_ANON_KEY: key } = process.env;
  if (!url || !key) return false;
  // The mobile_release_gate migration gives anon/authenticated SELECT only.
  // Privileged reconciliation reads the Play production track before writing.
  const endpoint = new URL('/rest/v1/mobile_release_gate', url);
  if (endpoint.protocol !== 'https:') return false;
  endpoint.search = new URLSearchParams({
    app: 'eq.admin',
    platform: 'eq.android',
    select: 'latest_live_build,source',
    limit: '2',
  });
  const response = await fetch(endpoint, {
    ...options,
    headers: { apikey: key },
  });
  if (!response.ok) return false;
  // The primary key is (app, platform). Fail closed if that invariant changes.
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) return false;
  const [live] = rows;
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
  const { status } = plan({
    platform: platforms.get(platform),
    candidate,
    storeValue,
  });
  if (!['OTA candidate', 'No Admin changes'].includes(status)) {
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
  // A previously published OTA can still override the store binary. Export
  // the candidate in that case so reverting to the embedded source can ship.
  if (
    status === 'No Admin changes' &&
    !(await getProductionManifest(platform, store.runtime))
  ) {
    return { noChanges: true };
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

if (import.meta.main && process.argv[2] === 'release-run') {
  const store = parseStoreBaseline(process.env.ADMIN_STORE_BASELINE);
  const verified = await verifyNativeReleaseRun(process.argv[3], store).catch(
    () => '',
  );
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `release_run=${verified}\n`);
} else if (import.meta.main) {
  const platform = process.argv[2];
  const storeValue = process.env.ADMIN_STORE_BASELINE;
  let result;
  try {
    result =
      process.env.ADMIN_HAS_PUBLISH_TOKEN === 'true'
        ? await checkCandidate(
            platform,
            process.env.ADMIN_RELEASE_CANDIDATE,
            storeValue,
          )
        : { reason: 'The Expo CI publishing token is missing.' };
    if (
      !result.reason &&
      !matchesNativeReleaseArtifact(platform, parseStoreBaseline(storeValue))
    ) {
      result = {
        reason: 'The baseline does not match a verified native release fingerprint artifact.',
      };
    }
  } catch {
    result = { reason: 'The release evidence could not be verified.' };
  }
  let summary =
    'Store baseline verified. Checking the candidate fingerprint before exporting the OTA.';
  if (result.reason) summary = `Native build required. ${result.reason}`;
  else if (result.noChanges)
    summary = 'The verified public build already contains the Admin changes.';
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  if (process.env.GITHUB_OUTPUT) {
    let outputs = 'eligible=false\n';
    if (result.noChanges) outputs += 'skip_native=true\n';
    else if (!result.reason)
      outputs = `eligible=true\nversion=${result.version}\nbuild_number=${result.number}\nruntime=${result.runtime}\n`;
    appendFileSync(process.env.GITHUB_OUTPUT, outputs);
  }
  process.stdout.write(summary + '\n');
}
