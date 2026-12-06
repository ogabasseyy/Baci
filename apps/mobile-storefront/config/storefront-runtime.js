const nativeStackSuffix = '-sdk58-rn0880-splashmotion1';

function resolveStorefrontRuntimes(
  appVersion,
  iosAppVersion,
  iosBuildNumber,
  environment = process.env
) {
  const iosRuntime = `${iosAppVersion}-ios${nativeStackSuffix}`;
  const androidRuntime = `${appVersion}-android${nativeStackSuffix}`;
  const legacyRuntime = environment.BACI_STOREFRONT_LEGACY_OTA_RUNTIME;
  const runtimes = {
    runtimeVersion: `${iosRuntime}-appcheck1`,
    androidRuntimeVersion: `${androidRuntime}-appcheck1`,
  };
  if (!legacyRuntime) return runtimes;

  // Only these released binaries can use the older runtime from new source.
  if (environment.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED !== 'false') {
    throw new Error(
      'Legacy storefront OTA export requires Quiz edge admission to be disabled.'
    );
  }
  if (
    environment.BACI_MOBILE_BUILD_PLATFORM === 'ios' &&
    iosAppVersion === '2.1.699' &&
    iosBuildNumber === '699' &&
    legacyRuntime === iosRuntime
  ) {
    return { ...runtimes, runtimeVersion: iosRuntime };
  }
  if (
    environment.BACI_MOBILE_BUILD_PLATFORM === 'android' &&
    appVersion === '2.0.1' &&
    legacyRuntime === androidRuntime
  ) {
    return { ...runtimes, androidRuntimeVersion: androidRuntime };
  }
  throw new Error(
    'Legacy storefront OTA runtime does not match a released build.'
  );
}

module.exports = { resolveStorefrontRuntimes };
