import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveStorefrontRuntimes } from './storefront-runtime.js';

const iosRuntime = '2.1.699-ios-sdk58-rn0880-splashmotion1';
const androidRuntime = '2.0.1-android-sdk58-rn0880-splashmotion1';
const legacyIosEnv = {
  BACI_MOBILE_BUILD_PLATFORM: 'ios',
  BACI_STOREFRONT_LEGACY_OTA_RUNTIME: iosRuntime,
  EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED: 'false',
};

test('only the target platform uses the verified pre-App Check runtime', () => {
  assert.deepEqual(
    resolveStorefrontRuntimes('2.0.1', '2.1.699', '699', legacyIosEnv),
    {
      runtimeVersion: iosRuntime,
      androidRuntimeVersion: `${androidRuntime}-appcheck1`,
    }
  );
  assert.deepEqual(
    resolveStorefrontRuntimes('2.0.1', '2.1.699', '699', {
      ...legacyIosEnv,
      BACI_MOBILE_BUILD_PLATFORM: 'android',
      BACI_STOREFRONT_LEGACY_OTA_RUNTIME: androidRuntime,
    }),
    {
      runtimeVersion: `${iosRuntime}-appcheck1`,
      androidRuntimeVersion: androidRuntime,
    }
  );
});

test('native builds still use App Check runtimes', () => {
  assert.deepEqual(
    resolveStorefrontRuntimes('2.0.1', '2.1.723', '723', {
      EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED: 'true',
    }),
    {
      runtimeVersion: '2.1.723-ios-sdk58-rn0880-splashmotion1-appcheck1',
      androidRuntimeVersion: `${androidRuntime}-appcheck1`,
    }
  );
});

test('legacy export requires the matching platform and build with Quiz admission off', () => {
  for (const environment of [
    { BACI_MOBILE_BUILD_PLATFORM: 'android' },
    {
      BACI_STOREFRONT_LEGACY_OTA_RUNTIME:
        '2.1.690-ios-sdk58-rn0880-splashmotion1',
    },
    { EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED: 'true' },
    { EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED: undefined },
  ]) {
    assert.throws(
      () =>
        resolveStorefrontRuntimes('2.0.1', '2.1.699', '699', {
          ...legacyIosEnv,
          ...environment,
        }),
      /Legacy storefront OTA/
    );
  }
  assert.throws(
    () => resolveStorefrontRuntimes('2.0.1', '2.1.699', '690', legacyIosEnv),
    /Legacy storefront OTA/
  );
});
