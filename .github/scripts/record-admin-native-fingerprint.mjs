import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function fail(code, message) {
  writeSync(2, `${message}\n`);
  process.exit(code);
}

const [platform, output] = process.argv.slice(2);
if (!['ios', 'android'].includes(platform) || !output) {
  throw new Error('Expected a platform (ios or android) and output JSON path.');
}

const root = process.cwd();
if (!existsSync(join(root, 'config/eas-update-config.js'))) {
  fail(6, 'Run the fingerprint recorder from apps/mobile-admin.');
}
const require = createRequire(pathToFileURL(join(root, 'package.json')));
const { buildEasUpdateConfig } = require('./config/eas-update-config.js');
const { resolveAppVersion, storeVersionMatchesBuildNumber } = require(
  './config/resolve-app-versions.js',
);
const version = resolveAppVersion(process.env);
const number =
  platform === 'ios'
    ? process.env.IOS_BUILD_NUMBER
    : process.env.ANDROID_VERSION_CODE;
const { runtimeVersion, updates } = buildEasUpdateConfig(process.env);
if (
  !version ||
  !/^[1-9][0-9]*$/.test(number ?? '') ||
  updates.requestHeaders?.['expo-channel-name'] !== 'production'
) {
  fail(
    2,
    'Fingerprint capture requires the production runtime and release build number.',
  );
}
if (!storeVersionMatchesBuildNumber(version, number)) {
  fail(3, 'The store version patch must equal the release build number.');
}

// Load the SDK's pinned fingerprint dependency even with pnpm's isolated layout.
const sdkRequire = createRequire(require.resolve('expo/package.json'));
const { createProjectHashAsync } = sdkRequire('@expo/fingerprint');
const tiktokToken = process.env.ADMIN_TIKTOK_APP_SECRET?.trim();
const extraSources = [];
if (process.env.ADMIN_TIKTOK_APP_ID?.trim() && tiktokToken) {
  // The native plugin reads the token outside serializable Expo config. CI
  // supplies it for iOS today. Any platform given the token must hash it.
  extraSources.push({
    type: 'contents',
    id: `admin-${platform}-tiktok-sdk-token`,
    contents: createHash('sha256').update(tiktokToken).digest('hex'),
    reasons: ['Admin native TikTok configuration'],
  });
}
let fingerprint;
try {
  fingerprint = await createProjectHashAsync(root, {
    platforms: [platform],
    extraSources,
  });
} catch {
  fail(4, 'The Expo SDK could not hash the project.');
}
if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(fingerprint)) {
  fail(5, 'Expo did not return a usable fingerprint.');
}
const gitRev = (ref) =>
  execFileSync('git', ['rev-parse', ref], { encoding: 'utf8' }).trim();
const receipt = {
  sha: gitRev('HEAD'),
  tree: gitRev('HEAD^{tree}'),
  platform,
  runtime: runtimeVersion,
  storeBuild: `${version} (${number})`,
  fingerprint,
};
// Store only the hash, never the sources or evaluated Expo configuration.
writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
