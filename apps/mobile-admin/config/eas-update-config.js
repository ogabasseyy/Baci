const { createHash } = require('node:crypto');
const { resolveUpdateChannel } = require('./resolve-update-channel.js');
const {
  DEFAULT_APP_VERSION,
  resolveAppVersion,
} = require('./resolve-app-versions.js');

const EAS_PROJECT_ID = '4b258ae6-fc8a-4b3d-bcbe-dfb3402203c9';
const EAS_UPDATE_URL = `https://u.expo.dev/${EAS_PROJECT_ID}`;
const ADMIN_IOS_BUNDLE_ID = 'com.ogabassey.baci';

function hashAdminOtaEnvironment(environment) {
  // EAS can inject variables while resolving the manifest for a prebuilt OTA.
  // Protect the effective release config as well as the uploaded bundle.
  const appEnvironment =
    /^(EXPO_PUBLIC_|ADMIN_TIKTOK_)|^(APP_VERSION|IOS_APP_VERSION|IOS_BUILD_NUMBER|ANDROID_VERSION_CODE|EXPO_APPLE_TEAM_ID|EXPO_UPDATE_CHANNEL|TIKTOK_SDK_DEBUG|EAS_BUILD_PROFILE)$/;
  const entries = Object.keys(environment)
    .sort()
    .filter((key) => appEnvironment.test(key) && environment[key])
    .map((key) => [key, environment[key]]);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

/**
 * App-version runtime + EAS Update settings for local release prebuilds.
 * Channel is derived from env so store binaries receive production OTAs.
 */
function buildEasUpdateConfig(environment = process.env) {
  const isDevelopmentBuild =
    environment.EAS_BUILD_PROFILE?.trim() === 'development';
  const appVersion = resolveAppVersion(environment) ?? DEFAULT_APP_VERSION;
  const runtimeVersion = `${appVersion}-sdk58-rn0880`;

  const updateChannel = resolveUpdateChannel(environment);
  const expectedRuntime = environment.BACI_ADMIN_OTA_EXPECTED_RUNTIME;
  const expectedEnvironment = environment.BACI_ADMIN_OTA_EXPECTED_ENV_HASH;
  if (
    expectedEnvironment &&
    hashAdminOtaEnvironment(environment) !== expectedEnvironment
  ) {
    throw new Error(
      'EAS environment overrides the Admin CI release configuration.'
    );
  }
  if (expectedRuntime && runtimeVersion !== expectedRuntime) {
    throw new Error('Admin OTA target runtime does not match the store build.');
  }
  if (
    expectedRuntime &&
    (isDevelopmentBuild || updateChannel !== 'production')
  ) {
    throw new Error('Admin CI OTA publishing requires the production channel.');
  }

  if (isDevelopmentBuild) {
    return {
      easProjectId: EAS_PROJECT_ID,
      runtimeVersion,
      updates: {
        enabled: false,
      },
    };
  }

  return {
    easProjectId: EAS_PROJECT_ID,
    runtimeVersion,
    updates: {
      // Release builds check in the background at launch and keep using the
      // embedded/cached bundle immediately. A downloaded update is applied on
      // the next restart, preserving a working startup path during outages.
      checkAutomatically: 'ON_LOAD',
      enableBsdiffPatchSupport: true,
      enabled: true,
      fallbackToCacheTimeout: 0,
      requestHeaders: {
        'expo-channel-name': updateChannel,
      },
      url: EAS_UPDATE_URL,
      useEmbeddedUpdate: true,
    },
  };
}

/**
 * Keep the physical-device development client on its last working project.
 * Do not set defaultLaunchURL: LAN addresses are ephemeral and a baked-in URL
 * would be unsafe for preview/release builds.
 */
function createExpoDevClientPlugin() {
  return [
    'expo-dev-client',
    {
      launchMode: 'most-recent',
    },
  ];
}

module.exports = {
  ADMIN_IOS_BUNDLE_ID,
  EAS_PROJECT_ID,
  EAS_UPDATE_URL,
  buildEasUpdateConfig,
  createExpoDevClientPlugin,
  hashAdminOtaEnvironment,
};
