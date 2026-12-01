const { describe, expect, it } = require('@jest/globals');
const {
  configureAppDelegate: configureSentryAppDelegate,
} = require('./withSentryNativeDiagnostics');
const {
  ANDROID_MEDIATION_DEPENDENCIES,
  IOS_MEDIATION_PODS,
  PANGLE_MAVEN_REPO_URL,
  configureAppBuildGradle,
  configureAppDelegate,
  configurePodfile,
  configureProjectBuildGradle,
} = require('./withGoogleMobileAdsMediation');

const SAMPLE_PROJECT_GRADLE = `allprojects {
  repositories {
    google()
    mavenCentral()
    maven { url 'https://www.jitpack.io' }
  }
}
`;

const SAMPLE_APP_GRADLE = `dependencies {
    implementation("com.facebook.react:react-android")
}
`;

const SAMPLE_PODFILE = `target 'Ogabassey' do
  use_expo_modules!
  config = use_native_modules!(config_command)
end
`;

const SAMPLE_APP_DELEGATE = `internal import Expo
import React

@main
class AppDelegate: ExpoAppDelegate {
  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    RNSentrySDK.start()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

describe('withGoogleMobileAdsMediation', () => {
  it('injects the scoped Pangle Maven repository idempotently', () => {
    const once = configureProjectBuildGradle(SAMPLE_PROJECT_GRADLE);
    const twice = configureProjectBuildGradle(once);

    expect(twice).toBe(once);
    expect(once).toContain(`url '${PANGLE_MAVEN_REPO_URL}'`);
    expect(once).toContain("includeGroup 'com.pangle.global'");
  });

  it('injects Meta, Pangle, and AppLovin Android adapter dependencies idempotently', () => {
    const once = configureAppBuildGradle(SAMPLE_APP_GRADLE);
    const twice = configureAppBuildGradle(once);

    expect(twice).toBe(once);
    for (const coordinate of ANDROID_MEDIATION_DEPENDENCIES) {
      expect(once).toContain(`implementation("${coordinate}")`);
    }
  });

  it('injects Meta, Pangle, and AppLovin iOS CocoaPods idempotently', () => {
    const once = configurePodfile(SAMPLE_PODFILE);
    const twice = configurePodfile(once);

    expect(twice).toBe(once);
    for (const { name, version } of IOS_MEDIATION_PODS) {
      expect(once).toContain(`pod '${name}', '${version}'`);
    }
  });

  it('configures AppDelegate Meta Audience Network ATT sync idempotently alongside Sentry', () => {
    const withSentry = configureSentryAppDelegate(SAMPLE_APP_DELEGATE);
    const once = configureAppDelegate(withSentry);
    const twice = configureAppDelegate(once);

    expect(twice).toBe(once);
    expect(once.match(/configureBaciAdMobMediationTracking\(\)/g)).toHaveLength(
      2
    );
    expect(once).toContain(
      'FBAdSettings.setAdvertiserTrackingEnabled(isAuthorized)'
    );
    expect(once).toContain('UIApplication.didBecomeActiveNotification');
    expect(once).toContain(
      'RNSentrySDK.start(configureOptions: configureBaciSentryDiagnostics)'
    );
  });
});
