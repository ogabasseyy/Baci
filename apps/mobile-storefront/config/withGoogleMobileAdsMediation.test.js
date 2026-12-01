const fs = require('node:fs');
const path = require('node:path');
const { describe, expect, it } = require('@jest/globals');
const {
  configureAppDelegate: configureSentryAppDelegate,
} = require('./withSentryNativeDiagnostics');
const {
  ANDROID_MEDIATION_DEPENDENCIES,
  IOS_GOOGLE_MOBILE_ADS_SDK_VERSION,
  IOS_MEDIATION_PODS,
  PANGLE_KEEP_XML,
  PANGLE_MAVEN_REPO_URL,
  configureAppBuildGradle,
  configureAppDelegate,
  configureMainApplication,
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

const SAMPLE_MAIN_APPLICATION = `class MainApplication : Application(), ReactApplication {
  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
`;

const SAMPLE_PODFILE = `platform :ios, '16.4'
target 'Ogabassey' do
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

  it('keeps Pangle Android resources from being stripped by shrinkResources', () => {
    const committedKeepXml = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/res/raw/keep_pangle.xml'
      ),
      'utf8'
    );

    expect(committedKeepXml).toBe(PANGLE_KEEP_XML);
    expect(committedKeepXml).toContain('tools:keep="@layout/tt_*');
  });

  it('configures Android MainApplication US-state privacy sync idempotently', () => {
    const once = configureMainApplication(SAMPLE_MAIN_APPLICATION);
    const twice = configureMainApplication(once);

    expect(twice).toBe(once);
    expect(once).toContain('AdSettings.setDataProcessingOptions');
    expect(once).toContain('AppLovinPrivacySettings.setDoNotSell');
    expect(once).toContain('PangleMediationAdapter.setPAConsent');
    expect(once).toContain('IABUSPrivacy_String');
    expect(once).toContain('IABGPP_GppSID');
  });

  it('injects GMA 13.3.0 and iOS mediation CocoaPods idempotently', () => {
    const once = configurePodfile(SAMPLE_PODFILE);
    const twice = configurePodfile(once);

    expect(twice).toBe(once);
    expect(once).toContain(
      `$RNGoogleMobileAdsSDKVersion = '${IOS_GOOGLE_MOBILE_ADS_SDK_VERSION}'`
    );
    for (const { name, version } of IOS_MEDIATION_PODS) {
      expect(once).toContain(`pod '${name}', '${version}'`);
    }
  });

  it('configures AppDelegate ATT and US-state privacy sync idempotently alongside Sentry', () => {
    const withSentry = configureSentryAppDelegate(SAMPLE_APP_DELEGATE);
    const once = configureAppDelegate(withSentry);
    const twice = configureAppDelegate(once);

    expect(twice).toBe(once);
    expect(once.match(/configureBaciAdMobMediationTracking\(\)/g)).toHaveLength(
      2
    );
    expect(once).toContain('if #unavailable(iOS 17.0)');
    expect(once).toContain(
      'FBAdSettings.setAdvertiserTrackingEnabled(isAuthorized)'
    );
    expect(once).toContain(
      'FBAdSettings.setDataProcessingOptions(["LDU"], country: 0, state: 0)'
    );
    expect(once).toContain('ALPrivacySettings.setDoNotSell(optedOut)');
    expect(once).toContain(
      'GADMediationAdapterPangle.setPAConsent(optedOut ? 0 : 1)'
    );
    expect(once).toContain('UserDefaults.didChangeNotification');
    expect(once).toContain(
      'RNSentrySDK.start(configureOptions: configureBaciSentryDiagnostics)'
    );
  });
});
