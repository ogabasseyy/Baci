import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyStorefrontOtaExpoConfig } from './verify-storefront-ota-expo-config.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW_PATH = path.resolve(
  SCRIPTS_DIR,
  '../workflows/storefront-ota-publish.yml'
);

function selectExportRuntime(platform, runtime, configuredQuizAdmission) {
  const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
  const step = workflow.match(
    /      - name: Select storefront OTA runtime\n[\s\S]*?        run: \|\n((?:          .*\n)+)/
  );
  assert.ok(step, 'The workflow must select the runtime before export');
  const directory = mkdtempSync(path.join(os.tmpdir(), 'ota-runtime-'));
  const output = path.join(directory, 'step-output');
  try {
    const result = spawnSync('bash', ['-c', step[1]], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        PLATFORM: platform,
        RUNTIME_VERSION: runtime,
        QUIZ_EDGE_ADMISSION_ENABLED: configuredQuizAdmission,
      },
    });
    if (result.status !== 0) return { error: result.stderr };
    return Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('='))
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('the workflow exports only the verified legacy runtimes with Quiz admission disabled', () => {
  for (const [platform, runtime] of [
    ['ios', '2.1.699-ios-sdk58-rn0880-splashmotion1'],
    ['android', '2.0.1-android-sdk58-rn0880-splashmotion1'],
  ]) {
    const selected = selectExportRuntime(platform, runtime, 'true');
    assert.equal(selected.legacy_runtime, runtime);
    assert.equal(selected.quiz_edge_admission_enabled, 'false');
  }
  for (const [platform, runtime] of [
    ['android', '2.1.699-ios-sdk58-rn0880-splashmotion1'],
    ['ios', '2.1.699-ios-sdk58-rn0880-splashmotion1-appcheck0'],
  ]) {
    assert.match(selectExportRuntime(platform, runtime, 'true').error, /Invalid/);
  }
});

test('historical targets remain available to an exact matching historical source', () => {
  for (const [platform, runtime] of [
    ['ios', '2.1.663'],
    ['ios', '2.1.690-ios-sdk58-rn0880-splashmotion1'],
    ['android', '2.0.1-android-sdk58-rn0880'],
  ]) {
    assert.equal(selectExportRuntime(platform, runtime, 'true').legacy_runtime, '');
  }
  for (const expectedRuntimeVersion of ['2.1.663', '2.1.690-ios-sdk58-rn0880-splashmotion1']) {
    assert.throws(
      () => verifyStorefrontOtaExpoConfig({
        publicConfig: { runtimeVersion: '2.1.690-ios-sdk58-rn0880-splashmotion1-appcheck1' },
        platform: 'ios',
        expectedRuntimeVersion,
      }),
      /does not match input runtime_version/
    );
  }
});

test('the workflow preserves configured Quiz admission on valid App Check runtimes', () => {
  const ios = selectExportRuntime(
    'ios',
    '2.1.723-ios-sdk58-rn0880-splashmotion1-appcheck1',
    'true'
  );
  assert.deepEqual(ios, {
    ios_app_version: '2.1.723',
    ios_build_number: '723',
    legacy_runtime: '',
    quiz_edge_admission_enabled: 'true',
  });
  const android = selectExportRuntime(
    'android',
    '2.0.1-android-sdk58-rn0880-splashmotion1-appcheck2',
    'false'
  );
  assert.equal(android.legacy_runtime, '');
  assert.equal(android.quiz_edge_admission_enabled, 'false');
  const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
  assert.match(
    workflow,
    /BACI_STOREFRONT_LEGACY_OTA_RUNTIME: \$\{\{ steps\.runtime\.outputs\.legacy_runtime \}\}/
  );
  assert.match(
    workflow,
    /EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED: \$\{\{ steps\.runtime\.outputs\.quiz_edge_admission_enabled \}\}/
  );
});

test('publish workflow fails closed when signing is enabled without a client-embeddable cert path', () => {
  const workflowText = readFileSync(WORKFLOW_PATH, 'utf8');
  assert.match(workflowText, /if \[\[ -z "\$CERT_PATH" \]\]; then/);
  assert.match(
    workflowText,
    /EXPO_PUBLIC_OTA_CODE_SIGNING_CERTIFICATE_PATH is missing/
  );
  assert.match(
    workflowText,
    /if \[\[ "\$base_url" != "https:\/\/ota\.ogabassey\.com" && "\$base_url" != "https:\/\/ota\.usebaci\.com" \]\]; then/
  );
  assert.match(
    workflowText,
    /if \[\[ "\$prev_mode" == "rollback_to_embedded" \|\| -z "\$prev_id" \]\]; then/
  );
  assert.match(
    workflowText,
    /environment: \$\{\{ inputs\.channel == 'production' && 'Production' \|\| 'Preview' \}\}/
  );
  assert.match(
    workflowText,
    /if \[\[ "\$ALLOW_UNSIGNED" != "true" \]\]; then/
  );
  assert.match(
    workflowText,
    /safe only for runtimes without code-signed binaries/
  );
  assert.match(
    workflowText,
    /cp apps\/ota-server\/scripts\/publish-ota-args\.mjs "\$RUNNER_TEMP\/"/
  );
  assert.match(
    workflowText,
    /cp apps\/ota-server\/scripts\/publish-ota-sanitize\.mjs "\$RUNNER_TEMP\/"/
  );
  assert.match(
    workflowText,
    /rb_args\+=\(--expected-current-update-id "\$published_id"\)/
  );
  assert.match(
    workflowText,
    /Compensating rollback FAILED!/
  );
  assert.match(
    workflowText,
    /vars\.EXPO_PUBLIC_OTA_CODE_SIGNING_CERTIFICATE_PATH \|\| \(inputs\.allow_unsigned != true && '\.\/certs\/ota-code-signing\.crt' \|\| ''\)/
  );
  assert.match(
    workflowText,
    /EXPO_PUBLIC_OTA_CODE_SIGNING_CERTIFICATE_PATH: \$\{\{ env\.EFFECTIVE_OTA_EXPORT_CERT_PATH \}\}/
  );
  assert.doesNotMatch(
    workflowText,
    /publish-ota\.mjs" "\$\{rb_args\[@\]\}" \|\| true/
  );
});

test('smoke-check and verify test files copied flat into RUNNER_TEMP run cleanly outside repo layout', () => {
  const workflowText = readFileSync(WORKFLOW_PATH, 'utf8');
  const copiedScripts = [
    ...workflowText.matchAll(
      /cp \.github\/scripts\/([^\s"]+\.mjs) "\$RUNNER_TEMP\/"/g
    ),
  ].map((match) => match[1]);
  assert.ok(
    copiedScripts.includes('verify-storefront-self-hosted-ota-export.test.mjs'),
    'Workflow must copy verify-storefront-self-hosted-ota-export.test.mjs to RUNNER_TEMP'
  );
  assert.ok(
    copiedScripts.includes('smoke-check-ota-manifest.test.mjs'),
    'Workflow must copy smoke-check-ota-manifest.test.mjs to RUNNER_TEMP'
  );

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ota-runner-temp-'));
  try {
    for (const file of copiedScripts) {
      copyFileSync(path.join(SCRIPTS_DIR, file), path.join(tempDir, file));
    }
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const output = execFileSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=spec',
        path.join(tempDir, 'smoke-check-ota-manifest.test.mjs'),
        path.join(tempDir, 'verify-storefront-self-hosted-ota-export.test.mjs'),
      ],
      { cwd: tempDir, env: childEnv, encoding: 'utf8' }
    );
    assert.match(output, /(?:ℹ|#)\s+fail\s+0\b/);
    const passMatch = /(?:ℹ|#)\s+pass\s+(\d+)\b/.exec(output);
    assert.ok(
      passMatch && Number(passMatch[1]) >= 4,
      `Expected >= 4 passing tests in RUNNER_TEMP, got:\n${output}`
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('publish workflow keeps expo-config.json public while asserting code signing against prebuild config', () => {
  const workflowText = readFileSync(WORKFLOW_PATH, 'utf8');
  assert.match(
    workflowText,
    /pnpm exec expo config --type public --json > "\$RUNNER_TEMP\/storefront-ota\/expo-config\.json"/
  );
  assert.match(
    workflowText,
    /pnpm exec expo config --type prebuild --json > "\$RUNNER_TEMP\/expo-config-prebuild\.json"/
  );
  assert.match(
    workflowText,
    /node "\$RUNNER_TEMP\/verify-storefront-ota-expo-config\.mjs"/
  );
});

test('verifyStorefrontOtaExpoConfig validates runtime from public config and signing from prebuild config', () => {
  const publicConfig = {
    runtimeVersion: '2.1.685-ios-sdk58-rn0880-splashmotion1',
    updates: { url: 'https://ota.ogabassey.com/api/manifest' },
  };
  const prebuildConfig = {
    ...publicConfig,
    updates: {
      ...publicConfig.updates,
      codeSigningCertificate: './certs/ota-code-signing.crt',
      codeSigningMetadata: { alg: 'rsa-v1_5-sha256', keyid: 'main' },
    },
  };

  assert.doesNotThrow(() =>
    verifyStorefrontOtaExpoConfig({
      publicConfig,
      prebuildConfig,
      platform: 'ios',
      expectedRuntimeVersion: '2.1.685-ios-sdk58-rn0880-splashmotion1',
      expectedKeyId: 'main',
      expectedCertPath: './certs/ota-code-signing.crt',
    })
  );

  assert.throws(
    () =>
      verifyStorefrontOtaExpoConfig({
        publicConfig,
        prebuildConfig: publicConfig,
        platform: 'ios',
        expectedRuntimeVersion: '2.1.685-ios-sdk58-rn0880-splashmotion1',
        expectedKeyId: 'main',
        expectedCertPath: './certs/ota-code-signing.crt',
      }),
    /Exported codeSigningCertificate \(\) does not match/
  );

  assert.throws(
    () =>
      verifyStorefrontOtaExpoConfig({
        publicConfig,
        prebuildConfig: {
          ...prebuildConfig,
          updates: {
            ...prebuildConfig.updates,
            codeSigningMetadata: { alg: 'rsa-v1_5-sha256', keyid: 'wrong' },
          },
        },
        platform: 'ios',
        expectedRuntimeVersion: '2.1.685-ios-sdk58-rn0880-splashmotion1',
        expectedKeyId: 'main',
        expectedCertPath: './certs/ota-code-signing.crt',
      }),
    /Exported codeSigningMetadata\.keyid \(wrong\) does not match/
  );

  assert.doesNotThrow(() =>
    verifyStorefrontOtaExpoConfig({
      publicConfig,
      prebuildConfig: undefined,
      platform: 'ios',
      expectedRuntimeVersion: '2.1.685-ios-sdk58-rn0880-splashmotion1',
      expectedKeyId: '',
      expectedCertPath: '',
    })
  );
});
