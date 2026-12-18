const {
  buildGoogleMobileAdsExpoPlugin,
} = require('./google-mobile-ads-config');

function createExpoPlugins({
  facebookSdkPlugin,
  sentryPlugin,
  tiktokBusinessPlugin,
}) {
  const googleMobileAdsPlugin = buildGoogleMobileAdsExpoPlugin(process.env);
  return [
    'expo-router',
    [
      'react-native-splash-motion',
      {
        source: './assets/splash-scene/native-splash.json',
        background: '#20000b',
        width: 420,
        // Fill the whole screen (cropping the scene's edges) instead of a
        // framed box at 90% of the screen.
        fit: 'cover',
        loop: false,
      },
    ],
    [
      'expo-navigation-bar',
      {
        enforceContrast: false,
        hidden: false,
        style: 'dark',
      },
    ],
    'expo-font',
    ['expo-audio', { enableBackgroundPlayback: false }],
    'expo-image',
    'expo-secure-store',
    'expo-sharing',
    'expo-tracking-transparency',
    'expo-web-browser',
    '@react-native-vector-icons/ionicons',
    '@react-native-vector-icons/fontawesome',
    '@react-native-vector-icons/feather',
    [
      'expo-notifications',
      {
        icon: './assets/images/icon.png',
        color: '#000000',
        defaultChannel: 'orders',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'Allow the app to access your camera for QR scans and checkout identity verification.',
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          // From-source ReactAndroid is owned by ./withReactNativeFromSource.js
          // (idempotent settings.gradle includeBuild). Do not also set
          // buildReactNativeFromSource — expo-build-properties appends without
          // deduping; the custom plugin survives clean and incremental prebuild.
          compileSdkVersion: 37,
          targetSdkVersion: 36,
          buildToolsVersion: '37.0.0',
          // Compress native libraries in Play-generated splits. Some Android
          // 11/Huawei installs report an incorrect nativeLibraryDir while
          // using direct APK loading, so extracted libraries give SoLoader a
          // reliable ABI-specific filesystem path for libc++_shared.so.
          useLegacyPackaging: true,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          // AGP 9.1 enables this by default. Keep the same DEX compaction on
          // Expo's AGP 8.12 toolchain without forcing an unsupported upgrade.
          extraProguardRules: [
            '-repackageclasses',
            '-keep class com.google.android.gms.internal.consent_sdk.** { *; }',
            '-keep class com.google.ads.mediation.** { *; }',
            '-keep class com.margelo.nitro.splashmotion.** { *; }',
            '-keep class * extends com.margelo.nitro.core.HybridObject { public <init>(...); }',
          ].join('\n'),
        },
        ios: {
          deploymentTarget: '16.4',
          // The clipping traversal fix must be compiled into Fabric. Expo's
          // prebuilt React Native core does not include local pnpm patches.
          buildReactNativeFromSource: true,
          useFrameworks: 'static',
          // Keep Expo consumers and their JSI provider on the same native ABI.
          usePrecompiledModules: false,
        },
      },
    ],
    ...(tiktokBusinessPlugin ? [tiktokBusinessPlugin] : []),
    // Google Mobile Ads and its native mediation adapters are always linked in
    // native builds (using Google sample IDs outside production).
    googleMobileAdsPlugin,
    './config/withGoogleMobileAdsMediation.js',
    './config/withFirebaseModularHeaders.js',
    './config/withObjCLinkerFlag.js',
    './config/withAdaptiveAndroidManifest.js',
    './config/withAndroidSystemBars.js',
    './config/withSplashMotionWindowBackground.js',
    './config/withAndroidGradleFixes.js',
    './config/withReactNativeFromSource.js',
    // Expo executes AppDelegate mods in reverse registration order. Register
    // our callback first so it sees Sentry's generated native initializer.
    ...(sentryPlugin
      ? ['./config/withSentryNativeDiagnostics.js', sentryPlugin]
      : []),
    [
      'posthog-react-native/expo',
      {
        skipOnConflict: true,
        uploadNativeSymbols: true,
      },
    ],
    './config/withPostHogXcodeCliPath.js',
    'expo-localization',
    'expo-apple-authentication',
    ...(facebookSdkPlugin ? [facebookSdkPlugin] : []),
  ];
}

module.exports = { createExpoPlugins };
