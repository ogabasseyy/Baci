import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
