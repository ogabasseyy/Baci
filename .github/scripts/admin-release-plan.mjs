import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const shaPattern = /^[0-9a-f]{40}$/;
const publicBuild = /^[a-zA-Z0-9][a-zA-Z0-9. ()_-]{0,79}$/;
const runtimeVersion = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;
const adminSource =
  /^apps\/mobile-admin\/(app|components|constants|context|hooks|lib|schemas|services|stores|types|utils)\/.+\.[jt]sx?$/;
// Keep test-only paths aligned with the mobile-admin Metro block list.
const adminTests =
  /^apps\/mobile-admin\/(?:.*\.(?:test|spec)\.(?:[jt]sx?|[cm][jt]s)$|(?:.*\/)?(?:__tests__\/|(?:vitest\.config\.ts|jest\.config\.js)$))/;
const fastlaneTests = /^apps\/mobile-admin\/fastlane\/.*\.test\.rb$/;
const nativeInputs =
  /^(apps\/mobile-admin\/|packages\/(shared|tiktok-business)\/|patches\/)/;
// The production workflows watch these shared inputs on main. Report-only
// and existing-binary submission workflows do not change the native build.
const workspaceInputs = new Set([
  '.npmrc',
  '.nvmrc',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  '.github/scripts/record-admin-native-fingerprint.mjs',
  '.github/scripts/admin-release-plan.mjs',
  '.github/scripts/admin-native-release-gate.mjs',
  '.github/scripts/admin-ota-manifest.mjs',
  '.github/scripts/publish-admin-ota.mjs',
  '.github/workflows/admin-ota-gate.yml',
]);
const platformInputs = {
  iOS: /^(apps\/mobile-admin\/(ios\/|fastlane\/.*|Gemfile(\.lock)?$|GoogleService-Info\.plist$)|\.github\/workflows\/ios-release\.yml$|\.github\/scripts\/patch-ios-activesupport\.rb$)/,
  Android:
    /^(apps\/mobile-admin\/(android\/|google-services\.json$)|\.github\/workflows\/android-release\.yml$|\.github\/actions\/(setup-pnpm-store|pnpm-install-cached)\/|\.github\/scripts\/(refuse-superseded-android-build|android-gradle-release|android-storefront-release|pnpm-install-with-retry)\.sh$|\.github\/scripts\/(android-ccache\.init\.gradle|expoAndroidGradleFixes\.js|patch-hermes-gradle\.mjs)$)/,
};

function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function isAncestor(base, candidate) {
  return (
    spawnSync('git', ['merge-base', '--is-ancestor', base, candidate], {
      stdio: 'ignore',
    }).status === 0
  );
}

export function parseStoreBaseline(value) {
  try {
    const { sha, runtime, storeBuild, fingerprint, releaseRun } = JSON.parse(value);
    if (
      typeof sha === 'string' &&
      shaPattern.test(sha) &&
      typeof runtime === 'string' &&
      runtimeVersion.test(runtime) &&
      typeof storeBuild === 'string' &&
      publicBuild.test(storeBuild)
    ) {
      return { sha, runtime, storeBuild, fingerprint, releaseRun };
    }
  } catch {
    // A malformed repository variable cannot supply a store baseline.
  }
}

function classifyPath(path, platform) {
  if (adminTests.test(path) || fastlaneTests.test(path)) return null;
  if (platformInputs[platform].test(path)) return 'native';
  if (Object.values(platformInputs).some((pattern) => pattern.test(path)))
    return null;
  if (adminSource.test(path)) return 'source';
  if (nativeInputs.test(path) || workspaceInputs.has(path)) return 'native';
  return null;
}

export function plan({ platform, candidate, previewBase, storeValue }) {
  if (typeof candidate !== 'string' || !shaPattern.test(candidate)) {
    return {
      status: 'Unknown',
      note: 'Candidate must be a full Git commit SHA.',
    };
  }
  const receipt = previewBase ? undefined : parseStoreBaseline(storeValue);
  const base = previewBase || receipt?.sha;
  if (!base) {
    return {
      status: 'Unknown',
      note: storeValue
        ? 'Invalid store baseline record.'
        : 'Store baseline is missing.',
    };
  }
  if (!shaPattern.test(base) || !isAncestor(base, candidate)) {
    return {
      status: 'Unknown',
      note: 'Baseline must be a Git commit in the candidate history.',
    };
  }

  // Disabling rename detection keeps both sides of a move visible to the screen.
  let paths;
  try {
    paths = git(
      'diff',
      '--no-renames',
      '--name-only',
      '-z',
      base,
      candidate,
      '--',
    ).split('\0');
  } catch {
    return {
      status: 'Unknown',
      note: 'Git could not compare the baseline with the candidate.',
    };
  }
  const native = paths.filter(
    (path) => classifyPath(path, platform) === 'native',
  );
  const source = paths.filter(
    (path) => classifyPath(path, platform) === 'source',
  );
  const comparison = receipt
    ? `Store build ${receipt.storeBuild}, runtime \`${receipt.runtime}\`, commit \`${base}\``
    : `PR preview against \`${base}\``;
  if (native.length)
    return { status: 'Native review', note: comparison, paths: native };
  if (source.length)
    return { status: 'OTA candidate', note: comparison, paths: source };
  return { status: 'No Admin changes', note: comparison };
}

function writeReport() {
  const candidate = process.env.ADMIN_RELEASE_CANDIDATE;
  if (
    !shaPattern.test(candidate ?? '') ||
    git('rev-parse', 'HEAD').trim() !== candidate
  ) {
    throw new Error(
      'Expected the full candidate commit SHA to match the checkout.',
    );
  }

  const previewBase = process.env.ADMIN_RELEASE_PREVIEW_BASE;
  const platforms = [
    ['iOS', process.env.ADMIN_IOS_STORE_BASELINE],
    ['Android', process.env.ADMIN_ANDROID_STORE_BASELINE],
  ];
  const report = [
    '## Admin release plan (report only)',
    '',
    `Candidate commit: \`${candidate}\``,
    '',
    'OTA candidates still require a matching native fingerprint and verification against the public store binary. This report does not control any build or publish job.',
    '',
    '| Platform | Path review | Comparison |',
    '| --- | --- | --- |',
  ];

  const details = [];
  for (const [platform, storeValue] of platforms) {
    const { status, note, paths } = plan({
      platform,
      candidate,
      previewBase,
      storeValue,
    });
    report.push(`| ${platform} | ${status} | ${note} |`);
    if (paths) {
      details.push(
        '',
        `### ${platform} · ${paths.length} ${status === 'Native review' ? 'review' : 'source'} paths`,
        '',
        '\`\`\`text',
      );
      for (const path of paths.slice(0, 25)) {
        details.push(JSON.stringify(path).replaceAll('\`', '\\u0060'));
      }
      if (paths.length > 25) details.push(`… ${paths.length - 25} more`);
      details.push('\`\`\`');
    }
  }

  const summary = [...report, ...details, ''].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } else {
    process.stdout.write(summary);
  }
}

if (import.meta.main) writeReport();
