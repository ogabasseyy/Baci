import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function verifyStorefrontOtaExpoConfig({
  publicConfig,
  prebuildConfig,
  platform,
  expectedRuntimeVersion,
  expectedKeyId = '',
  expectedCertPath = '',
}) {
  const actualRuntimeVersion =
    platform === 'ios'
      ? (publicConfig?.ios?.runtimeVersion ?? publicConfig?.runtimeVersion)
      : (publicConfig?.android?.runtimeVersion ?? publicConfig?.runtimeVersion);
  if (actualRuntimeVersion !== expectedRuntimeVersion) {
    throw new Error(
      `Exported ${platform} runtimeVersion (${actualRuntimeVersion}) does not match input runtime_version (${expectedRuntimeVersion}).`
    );
  }
  if (expectedCertPath) {
    if (prebuildConfig?.updates?.codeSigningCertificate !== expectedCertPath) {
      throw new Error(
        `Exported codeSigningCertificate (${prebuildConfig?.updates?.codeSigningCertificate ?? ''}) does not match EXPO_PUBLIC_OTA_CODE_SIGNING_CERTIFICATE_PATH.`
      );
    }
    const actualKeyId = prebuildConfig?.updates?.codeSigningMetadata?.keyid ?? '';
    if (actualKeyId !== expectedKeyId) {
      throw new Error(
        `Exported codeSigningMetadata.keyid (${actualKeyId}) does not match EFFECTIVE_OTA_SIGNING_KEY_ID (${expectedKeyId}).`
      );
    }
  }
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  const [
    configPath,
    prebuildConfigPath,
    platform,
    expectedRuntimeVersion,
    expectedKeyId = '',
    expectedCertPath = '',
  ] = process.argv.slice(2);
  if (!configPath || !platform || !expectedRuntimeVersion) {
    throw new Error(
      'Usage: verify-storefront-ota-expo-config <publicConfigPath> <prebuildConfigPath> <platform> <expectedRuntimeVersion> [expectedKeyId] [expectedCertPath]'
    );
  }
  const publicConfig = JSON.parse(readFileSync(configPath, 'utf8'));
  const prebuildConfig = expectedCertPath
    ? JSON.parse(readFileSync(prebuildConfigPath, 'utf8'))
    : undefined;
  verifyStorefrontOtaExpoConfig({
    publicConfig,
    prebuildConfig,
    platform,
    expectedRuntimeVersion,
    expectedKeyId,
    expectedCertPath,
  });
}
