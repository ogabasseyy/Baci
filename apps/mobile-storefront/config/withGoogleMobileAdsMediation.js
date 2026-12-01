const {
  withAppBuildGradle,
  withAppDelegate,
  withDangerousMod,
  withProjectBuildGradle,
} = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const PANGLE_MAVEN_REPO_URL =
  'https://artifact.bytedance.com/repository/pangle';

// Pinned to adapter releases whose play-services-ads dependency is <= 25.0.0
// so Android builds stay compatible with react-native-google-mobile-ads@16.3.4
// and React Native's Kotlin 2.1 toolchain.
const ANDROID_MEDIATION_DEPENDENCIES = [
  'com.google.ads.mediation:facebook:6.21.0.1',
  'com.google.ads.mediation:pangle:7.9.1.1.0',
  'com.google.ads.mediation:applovin:13.6.1.0',
];

// Pinned to adapter releases declaring Google-Mobile-Ads-SDK ~> 13.0 so
// CocoaPods resolves cleanly against react-native-google-mobile-ads@16.3.4's
// Google-Mobile-Ads-SDK 13.1.0 static framework.
const IOS_MEDIATION_PODS = [
  { name: 'GoogleMobileAdsMediationFacebook', version: '6.21.1.0' },
  { name: 'GoogleMobileAdsMediationPangle', version: '7.9.1.1.0' },
  { name: 'GoogleMobileAdsMediationAppLovin', version: '13.6.2.0' },
];

const MAVEN_BEGIN = '// @generated begin baci-admob-mediation-maven';
const MAVEN_END = '// @generated end baci-admob-mediation-maven';
const DEPS_BEGIN = '// @generated begin baci-admob-mediation-deps';
const DEPS_END = '// @generated end baci-admob-mediation-deps';
const PODS_BEGIN = '# @generated begin baci-admob-mediation-pods';
const PODS_END = '# @generated end baci-admob-mediation-pods';
const SWIFT_IMPORTS_BEGIN = '// @generated begin baci-admob-mediation-imports';
const SWIFT_IMPORTS_END = '// @generated end baci-admob-mediation-imports';
const SWIFT_HELPER_BEGIN = '// @generated begin baci-admob-mediation';
const SWIFT_HELPER_END = '// @generated end baci-admob-mediation';

function safePathJoin(projectRoot, ...segments) {
  const resolvedRoot = path.resolve(projectRoot);
  const targetPath = path.resolve(resolvedRoot, ...segments);
  if (
    !targetPath.startsWith(resolvedRoot + path.sep) &&
    targetPath !== resolvedRoot
  ) {
    throw new Error(
      `Path traversal detected: ${targetPath} is outside project root`
    );
  }
  return targetPath;
}

function stripGeneratedBlock(contents, beginMarker, endMarker) {
  const escapedBegin = beginMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedEnd = endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `\\n?[ \\t]*${escapedBegin}[\\s\\S]*?${escapedEnd}\\n?`,
    'g'
  );
  return contents.replace(pattern, '\n');
}

function configureProjectBuildGradle(contents) {
  const cleaned = stripGeneratedBlock(contents, MAVEN_BEGIN, MAVEN_END);
  const block = [
    `    ${MAVEN_BEGIN}`,
    '    maven {',
    `      url '${PANGLE_MAVEN_REPO_URL}'`,
    '      content {',
    "        includeGroup 'com.pangle.global'",
    '      }',
    '    }',
    `    ${MAVEN_END}`,
  ].join('\n');

  const anchor =
    /(allprojects\s*\{[\s\S]*?repositories\s*\{[\s\S]*?mavenCentral\(\))/;
  if (!anchor.test(cleaned)) {
    throw new Error(
      'Could not find allprojects.repositories.mavenCentral() in android/build.gradle'
    );
  }
  return cleaned.replace(anchor, `$1\n${block}`);
}

function configureAppBuildGradle(contents) {
  const cleaned = stripGeneratedBlock(contents, DEPS_BEGIN, DEPS_END);
  const lines = [
    `    ${DEPS_BEGIN}`,
    ...ANDROID_MEDIATION_DEPENDENCIES.map(
      (coordinate) => `    implementation("${coordinate}")`
    ),
    `    ${DEPS_END}`,
  ].join('\n');

  const anchor = /(dependencies\s*\{\s*\n)/;
  if (!anchor.test(cleaned)) {
    throw new Error(
      'Could not find dependencies block in android/app/build.gradle'
    );
  }
  return cleaned.replace(anchor, `$1${lines}\n`);
}

function configurePodfile(contents) {
  const cleaned = stripGeneratedBlock(contents, PODS_BEGIN, PODS_END);
  const lines = [
    `  ${PODS_BEGIN}`,
    ...IOS_MEDIATION_PODS.map(
      ({ name, version }) => `  pod '${name}', '${version}'`
    ),
    `  ${PODS_END}`,
  ].join('\n');

  const anchor = /(use_expo_modules!\s*\n)/;
  if (!anchor.test(cleaned)) {
    throw new Error('Could not find use_expo_modules! in ios/Podfile');
  }
  return cleaned.replace(anchor, `$1${lines}\n`);
}

function configureAppDelegate(contents) {
  let result = stripGeneratedBlock(
    contents,
    SWIFT_IMPORTS_BEGIN,
    SWIFT_IMPORTS_END
  );
  result = stripGeneratedBlock(result, SWIFT_HELPER_BEGIN, SWIFT_HELPER_END);
  result = result.replace(
    /\n[ \t]*configureBaciAdMobMediationTracking\(\)/g,
    ''
  );

  const importsBlock = [
    SWIFT_IMPORTS_BEGIN,
    '#if canImport(AppTrackingTransparency)',
    'import AppTrackingTransparency',
    '#endif',
    '#if canImport(FBAudienceNetwork)',
    'import FBAudienceNetwork',
    '#endif',
    SWIFT_IMPORTS_END,
  ].join('\n');

  const launchAnchor =
    /^([ \t]*)(return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\))/m;
  if (!launchAnchor.test(result)) {
    throw new Error(
      'Could not find super.application(application, didFinishLaunchingWithOptions:) in AppDelegate.swift'
    );
  }

  result = `${importsBlock}\n${result.trimStart()}`;
  result = result.replace(
    launchAnchor,
    '$1configureBaciAdMobMediationTracking()\n$1$2'
  );

  const helperBlock = [
    SWIFT_HELPER_BEGIN,
    'private var didConfigureBaciAdMobMediationTracking = false',
    '',
    'private func configureBaciAdMobMediationTracking() {',
    '  guard !didConfigureBaciAdMobMediationTracking else { return }',
    '  didConfigureBaciAdMobMediationTracking = true',
    '  syncBaciMetaAudienceNetworkTracking()',
    '  NotificationCenter.default.addObserver(',
    '    forName: UIApplication.didBecomeActiveNotification,',
    '    object: nil,',
    '    queue: .main',
    '  ) { _ in',
    '    syncBaciMetaAudienceNetworkTracking()',
    '  }',
    '}',
    '',
    'private func syncBaciMetaAudienceNetworkTracking() {',
    '#if canImport(AppTrackingTransparency) && canImport(FBAudienceNetwork)',
    '  let isAuthorized = ATTrackingManager.trackingAuthorizationStatus == .authorized',
    '  FBAdSettings.setAdvertiserTrackingEnabled(isAuthorized)',
    '#endif',
    '}',
    SWIFT_HELPER_END,
  ].join('\n');

  return `${result.trimEnd()}\n\n${helperBlock}\n`;
}

function withGoogleMobileAdsMediation(config) {
  let nextConfig = withProjectBuildGradle(config, (inner) => {
    inner.modResults.contents = configureProjectBuildGradle(
      inner.modResults.contents
    );
    return inner;
  });

  nextConfig = withAppBuildGradle(nextConfig, (inner) => {
    inner.modResults.contents = configureAppBuildGradle(
      inner.modResults.contents
    );
    return inner;
  });

  nextConfig = withDangerousMod(nextConfig, [
    'ios',
    (inner) => {
      // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal
      const podfilePath = safePathJoin(
        inner.modRequest.projectRoot,
        'ios',
        'Podfile'
      );
      const current = fs.readFileSync(podfilePath, 'utf8');
      fs.writeFileSync(podfilePath, configurePodfile(current));
      return inner;
    },
  ]);

  nextConfig = withAppDelegate(nextConfig, (inner) => {
    if (inner.modResults.language !== 'swift') {
      throw new Error(
        'AdMob mediation tracking sync requires the storefront Swift AppDelegate.'
      );
    }
    inner.modResults.contents = configureAppDelegate(inner.modResults.contents);
    return inner;
  });

  return nextConfig;
}

module.exports = withGoogleMobileAdsMediation;
module.exports.ANDROID_MEDIATION_DEPENDENCIES = ANDROID_MEDIATION_DEPENDENCIES;
module.exports.IOS_MEDIATION_PODS = IOS_MEDIATION_PODS;
module.exports.PANGLE_MAVEN_REPO_URL = PANGLE_MAVEN_REPO_URL;
module.exports.configureAppBuildGradle = configureAppBuildGradle;
module.exports.configureAppDelegate = configureAppDelegate;
module.exports.configurePodfile = configurePodfile;
module.exports.configureProjectBuildGradle = configureProjectBuildGradle;
