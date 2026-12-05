import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkCandidate } from './admin-native-release-gate.mjs';
import { getProductionManifest, hashPublicExpoExtra } from './admin-ota-manifest.mjs';
import { parseStoreBaseline } from './admin-release-plan.mjs';
import { hashAdminOtaEnvironment } from '../../apps/mobile-admin/config/eas-update-config.js';

const updateId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sortedHashes = (hashes) => hashes.toSorted();
const easEnvironmentKeys = new Set([
  'PATH', 'HOME', 'USER', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'CI',
  'NODE_OPTIONS', 'EXPO_TOKEN', 'EXPO_NO_DOTENV', 'EXPO_UPDATE_CHANNEL',
  'EXPO_APPLE_TEAM_ID', 'EAS_BUILD_PROFILE', 'BACI_ADMIN_OTA_EXPECTED_RUNTIME',
  'APP_VERSION', 'IOS_APP_VERSION', 'IOS_BUILD_NUMBER', 'ANDROID_VERSION_CODE',
  'TIKTOK_SDK_DEBUG', 'ADMIN_TIKTOK_APP_ID', 'ADMIN_TIKTOK_APP_SECRET',
  'ADMIN_TIKTOK_APP_STORE_ID', 'ADMIN_TIKTOK_DISABLE_SKAN',
]);

export function easPublishEnvironment(environment) {
  const env = Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) => name.startsWith('EXPO_PUBLIC_') || easEnvironmentKeys.has(name),
    ),
  );
  env.BACI_ADMIN_OTA_EXPECTED_ENV_HASH = hashAdminOtaEnvironment(env);
  return env;
}

export function matchesFingerprint(store, capture, candidate, platform) {
  return Boolean(
    store?.fingerprint &&
      capture.sha === candidate &&
      capture.platform === platform &&
      capture.runtime === store.runtime &&
      capture.storeBuild === store.storeBuild &&
      capture.fingerprint === store.fingerprint,
  );
}

export function readExport(directory, platform) {
  const root = realpathSync(directory);
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const metadata = JSON.parse(
    readFileSync(resolve(root, 'metadata.json'), 'utf8'),
  );
  const info = metadata.fileMetadata?.[platform];
  if (
    metadata.version !== 0 ||
    metadata.bundler !== 'metro' ||
    !info ||
    Object.keys(metadata.fileMetadata).length !== 1
  ) {
    throw new Error('The Expo export does not match the requested platform.');
  }
  const assets = info.assets ?? [];
  if (!Array.isArray(assets)) {
    throw new Error('The Expo export metadata has an invalid asset list.');
  }

  const hashFile = (path) => {
    const file = realpathSync(resolve(root, path));
    if (file === root || !file.startsWith(prefix)) {
      throw new Error('Export metadata refers to a file outside the export.');
    }
    return createHash('sha256').update(readFileSync(file)).digest('base64url');
  };
  return {
    launchHash: hashFile(info.bundle),
    assetHashes: sortedHashes(assets.map((asset) => hashFile(asset.path))),
  };
}

function containsNativeToken(value, token) {
  return (
    value === token ||
    Boolean(
      value && typeof value === 'object' &&
      Object.values(value).some((child) => containsNativeToken(child, token)),
    )
  );
}

function matchesArtifact(manifest, runtime, artifact, nativeToken) {
  if (!manifest) return false;
  // Match the exact token anywhere in metadata, including newly shaped fields.
  if (nativeToken && containsNativeToken(manifest.extra, nativeToken)) {
    return false;
  }
  const plugins = manifest.extra?.expoClient?.plugins;
  const hasNativeAppSecret =
    Array.isArray(plugins) &&
    plugins.some(
      (plugin) =>
        Array.isArray(plugin) &&
        (typeof plugin[1]?.appSecret === 'string' ||
          typeof plugin[1]?.ios?.appSecret === 'string' ||
          typeof plugin[1]?.android?.appSecret === 'string'),
    );
  return (
    !hasNativeAppSecret &&
    manifest.runtimeVersion === runtime &&
    hashPublicExpoExtra(manifest.extra?.expoClient?.extra) === artifact.publicExtraHash &&
    updateId.test(manifest.id) &&
    manifest.launchAsset?.hash === artifact.launchHash &&
    Array.isArray(manifest.assets) &&
    JSON.stringify(sortedHashes(manifest.assets.map((asset) => asset.hash))) ===
      JSON.stringify(artifact.assetHashes)
  );
}

export async function releaseAdminOta({
  platform,
  runtime,
  candidate,
  artifact,
  stillEligible,
  getManifest,
  publish,
  wait = delay,
  onVerified,
  nativeToken,
}) {
  const existing = await getManifest();
  if (matchesArtifact(existing, runtime, artifact, nativeToken))
    return stillEligible();
  if (!(await stillEligible())) return false;

  let update;
  try {
    const receipt = await publish();
    if (!Array.isArray(receipt) || receipt.length !== 1) return false;
    [update] = receipt;
    if (
      update?.platform !== platform ||
      update.gitCommitHash !== candidate ||
      update.runtimeVersion !== runtime ||
      !updateId.test(update.id)
    )
      return false;
  } catch {
    // The request may have reached EAS. Reconcile read-only against production.
  }

  // EAS may serve an earlier manifest until the production cache advances.
  for (let attempt = 0; attempt < 5; attempt++) {
    const live = await getManifest().catch((error) => {
      if (error?.code === 'EXPO_UPDATE_DIRECTIVE') throw error;
      return null;
    });
    if (
      (!update || live?.id === update.id) &&
      matchesArtifact(live, runtime, artifact, nativeToken)
    ) {
      onVerified?.(live.id);
      return stillEligible();
    }
    if (attempt < 4) await wait(4000);
  }
  return false;
}

async function isCurrentMain(candidate) {
  const { GITHUB_REPOSITORY: repo, GH_TOKEN, GITHUB_API_URL } = process.env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !GH_TOKEN) return false;
  const response = await fetch(
    `${GITHUB_API_URL}/repos/${repo}/git/ref/heads/main`,
    {
      headers: {
        authorization: `Bearer ${GH_TOKEN}`,
        accept: 'application/vnd.github+json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) return false;
  return (await response.json()).object?.sha === candidate;
}

if (import.meta.main) {
  const [mode, platform, capturePath, directory, easPath] =
    process.argv.slice(2);
  if (
    !['fingerprint', 'publish'].includes(mode) ||
    !['ios', 'android'].includes(platform) ||
    !capturePath ||
    (mode === 'publish' && (!directory || !easPath))
  ) {
    throw new Error(
      'Expected fingerprint <platform> <receipt> or publish <platform> <receipt> <export directory> <EAS CLI>.',
    );
  }
  const {
    ADMIN_RELEASE_CANDIDATE: candidate,
    ADMIN_STORE_BASELINE: storeValue,
    BACI_ADMIN_OTA_EXPECTED_RUNTIME: expectedRuntime,
    EXPO_TOKEN,
  } = process.env;
  const store = parseStoreBaseline(storeValue);
  let accepted = false;
  let verifiedUpdate;
  try {
    const capture = JSON.parse(readFileSync(capturePath, 'utf8'));
    accepted =
      matchesFingerprint(store, capture, candidate, platform) &&
      store.runtime === expectedRuntime;
    if (mode === 'publish' && accepted) {
      const publicExtraHash = readFileSync(process.env.ADMIN_EXPO_PUBLIC_EXTRA_HASH_PATH, 'utf8').trim();
      if (!/^[0-9a-f]{64}$/.test(publicExtraHash)) throw new Error('Missing public Expo metadata hash.');
      const artifact = { ...readExport(directory, platform), publicExtraHash };
      accepted =
        Boolean(EXPO_TOKEN) &&
        (await releaseAdminOta({
          platform,
          runtime: store.runtime,
          candidate,
          artifact,
          nativeToken: process.env.ADMIN_TIKTOK_APP_SECRET?.trim(),
          stillEligible: async () =>
            Boolean((await checkCandidate(platform, candidate, storeValue)).version) &&
            (await isCurrentMain(candidate)),
          getManifest: () => getProductionManifest(platform, store.runtime),
          onVerified: (id) => {
            verifiedUpdate = id;
          },
          publish: () =>
            JSON.parse(
              execFileSync(
                easPath,
                [
                  'update',
                  '--channel',
                  'production',
                  '--environment',
                  'production',
                  '--platform',
                  platform,
                  '--message',
                  `Admin main ${candidate}`,
                  '--skip-bundler',
                  '--input-dir',
                  directory,
                  '--json',
                  '--non-interactive',
                ],
                {
                  encoding: 'utf8',
                  stdio: ['ignore', 'pipe', 'inherit'],
                  timeout: 8 * 60_000,
                  env: easPublishEnvironment(process.env),
                },
              ),
            ),
        }));
    }
  } catch {
    accepted = false;
  }
  const output = mode === 'publish' ? 'skip_native' : 'matches';
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${output}=${accepted}\n`);
  }
  let message = accepted
    ? 'Candidate runtime and fingerprint match the store build.'
    : 'The candidate fingerprint could not be matched. Native build required.';
  if (mode === 'publish') {
    message = 'The OTA could not be confirmed. Native build required.';
    if (accepted) message = 'Verified the exported OTA on Expo production.';
    else if (verifiedUpdate)
      message = `Verified Expo production update ${verifiedUpdate}, but release eligibility changed or could not be verified. Native build required.`;
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  }
  process.stdout.write(`${message}\n`);
}
