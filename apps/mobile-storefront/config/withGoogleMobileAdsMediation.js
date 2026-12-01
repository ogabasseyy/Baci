const {
  IOSConfig,
  withAppBuildGradle,
  withAppDelegate,
  withDangerousMod,
  withMainApplication,
  withPodfile,
  withProjectBuildGradle,
  withXcodeProject,
} = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const PANGLE_MAVEN_REPO_URL =
  'https://artifact.bytedance.com/repository/pangle';

// Pinned <= play-services-ads 25.0.0 for RN Kotlin 2.1 compatibility.
const ANDROID_MEDIATION_DEPENDENCIES = [
  'com.google.ads.mediation:facebook:6.21.0.1',
  'com.google.ads.mediation:pangle:7.9.1.1.0',
  'com.google.ads.mediation:applovin:13.6.1.0',
];

// Overridden via $RNGoogleMobileAdsSDKVersion because Meta >= 6.21.1.1 and
// Pangle >= 7.9.1.1.1 (required to forward tagForUnderAgeOfConsent on iOS)
// declare Google-Mobile-Ads-SDK ~> 13.3, while Android forwards TFUA on 25.0.0.
const IOS_GOOGLE_MOBILE_ADS_SDK_VERSION = '13.3.0';

const IOS_MEDIATION_PODS = [
  { name: 'GoogleMobileAdsMediationFacebook', version: '6.22.1.0' },
  { name: 'GoogleMobileAdsMediationPangle', version: '7.9.1.1.1' },
  { name: 'GoogleMobileAdsMediationAppLovin', version: '13.6.4.0' },
];

const ANDROID_NATIVE_FILES = [
  'BaciAdMobMediationPrivacy.kt',
  'BaciAdMobGppDecoder.kt',
];
const IOS_NATIVE_FILES = [
  'BaciAdMobMediationPrivacy.swift',
  'BaciAdMobGppDecoder.swift',
];

const PANGLE_KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@layout/tt_*,@drawable/tt_*,@mipmap/tt_*,@string/tt_*,@color/tt_*,@dimen/tt_*,@style/tt_*,@id/tt_*,@anim/tt_*,@raw/tt_*" />
`;

const MAVEN_BEGIN = '// @generated begin baci-admob-mediation-maven';
const MAVEN_END = '// @generated end baci-admob-mediation-maven';
const DEPS_BEGIN = '// @generated begin baci-admob-mediation-deps';
const DEPS_END = '// @generated end baci-admob-mediation-deps';
const PODS_SDK_BEGIN = '# @generated begin baci-admob-sdk-version';
const PODS_SDK_END = '# @generated end baci-admob-sdk-version';
const PODS_BEGIN = '# @generated begin baci-admob-mediation-pods';
const PODS_END = '# @generated end baci-admob-mediation-pods';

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
    `(^|\\n)[ \\t]*${escapedBegin}[\\s\\S]*?${escapedEnd}\\n?`,
    'g'
  );
  return contents.replace(pattern, '$1');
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

function configureMainApplication(contents) {
  const result = contents.replace(
    /\n[ \t]*configureBaciAdMobMediationPrivacy\(this\)/g,
    ''
  );
  const onCreateAnchor = /^([ \t]*)(loadReactNative\(this\))/m;
  if (!onCreateAnchor.test(result)) {
    throw new Error(
      'Could not find loadReactNative(this) in MainApplication.kt'
    );
  }
  return `${result
    .replace(onCreateAnchor, '$1configureBaciAdMobMediationPrivacy(this)\n$1$2')
    .trimEnd()}\n`;
}

function configurePodfile(contents) {
  let cleaned = stripGeneratedBlock(contents, PODS_SDK_BEGIN, PODS_SDK_END);
  cleaned = stripGeneratedBlock(cleaned, PODS_BEGIN, PODS_END);
  const sdkPinBlock = `${PODS_SDK_BEGIN}\n$RNGoogleMobileAdsSDKVersion = '${IOS_GOOGLE_MOBILE_ADS_SDK_VERSION}'\n${PODS_SDK_END}`;
  const platformAnchor = /(platform :ios[^\n]*\n)/;
  if (!platformAnchor.test(cleaned)) {
    throw new Error('Could not find platform :ios in ios/Podfile');
  }
  cleaned = cleaned.replace(platformAnchor, `${sdkPinBlock}\n$1`);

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
  const result = contents.replace(
    /\n[ \t]*configureBaciAdMobMediationTracking\(\)/g,
    ''
  );
  const launchAnchor =
    /^([ \t]*)(return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\))/m;
  if (!launchAnchor.test(result)) {
    throw new Error(
      'Could not find super.application(application, didFinishLaunchingWithOptions:) in AppDelegate.swift'
    );
  }
  return `${result
    .replace(launchAnchor, '$1configureBaciAdMobMediationTracking()\n$1$2')
    .trimStart()
    .trimEnd()}\n`;
}

function copyTemplateFiles(templateNames, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const templateDir = path.join(__dirname, 'admob-mediation');
  for (const name of templateNames) {
    const src = path.join(templateDir, name);
    const dst = path.join(targetDir, name);
    fs.writeFileSync(dst, fs.readFileSync(src, 'utf8'));
  }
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

  nextConfig = withMainApplication(nextConfig, (inner) => {
    inner.modResults.contents = configureMainApplication(
      inner.modResults.contents
    );
    return inner;
  });

  nextConfig = withDangerousMod(nextConfig, [
    'android',
    (inner) => {
      // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal
      const keepPath = safePathJoin(
        inner.modRequest.projectRoot,
        'android',
        'app',
        'src',
        'main',
        'res',
        'raw',
        'keep_pangle.xml'
      );
      fs.mkdirSync(path.dirname(keepPath), { recursive: true });
      fs.writeFileSync(keepPath, PANGLE_KEEP_XML);

      const packageName = inner.android?.package ?? 'com.ogabassey.store';
      // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal
      const kotlinDir = safePathJoin(
        inner.modRequest.projectRoot,
        'android',
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.')
      );
      copyTemplateFiles(ANDROID_NATIVE_FILES, kotlinDir);
      return inner;
    },
  ]);

  nextConfig = withPodfile(nextConfig, (inner) => {
    inner.modResults.contents = configurePodfile(inner.modResults.contents);
    return inner;
  });

  nextConfig = withAppDelegate(nextConfig, (inner) => {
    if (inner.modResults.language !== 'swift') {
      throw new Error(
        'AdMob mediation tracking sync requires the storefront Swift AppDelegate.'
      );
    }
    inner.modResults.contents = configureAppDelegate(inner.modResults.contents);
    return inner;
  });

  nextConfig = withXcodeProject(nextConfig, (inner) => {
    const projectName = IOSConfig.XcodeUtils.getProjectName(
      inner.modRequest.projectRoot
    );
    // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal
    const iosTargetDir = safePathJoin(
      inner.modRequest.projectRoot,
      'ios',
      projectName
    );
    copyTemplateFiles(IOS_NATIVE_FILES, iosTargetDir);
    for (const fileName of IOS_NATIVE_FILES) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath: `${projectName}/${fileName}`,
        groupName: projectName,
        project: inner.modResults,
      });
    }
    return inner;
  });

  return nextConfig;
}

module.exports = withGoogleMobileAdsMediation;
module.exports.ANDROID_MEDIATION_DEPENDENCIES = ANDROID_MEDIATION_DEPENDENCIES;
module.exports.IOS_GOOGLE_MOBILE_ADS_SDK_VERSION =
  IOS_GOOGLE_MOBILE_ADS_SDK_VERSION;
module.exports.IOS_MEDIATION_PODS = IOS_MEDIATION_PODS;
module.exports.PANGLE_KEEP_XML = PANGLE_KEEP_XML;
module.exports.PANGLE_MAVEN_REPO_URL = PANGLE_MAVEN_REPO_URL;
module.exports.configureAppBuildGradle = configureAppBuildGradle;
module.exports.configureAppDelegate = configureAppDelegate;
module.exports.configureMainApplication = configureMainApplication;
module.exports.configurePodfile = configurePodfile;
module.exports.configureProjectBuildGradle = configureProjectBuildGradle;
