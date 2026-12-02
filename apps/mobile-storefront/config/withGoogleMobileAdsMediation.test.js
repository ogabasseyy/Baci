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
  MINTEGRAL_KEEP_XML,
  MINTEGRAL_MAVEN_REPO_URL,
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
  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // add(MyReactNativePackage())
        }
    )
  }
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
  it('injects the scoped Pangle and Mintegral Maven repositories idempotently', () => {
    const once = configureProjectBuildGradle(SAMPLE_PROJECT_GRADLE);
    const twice = configureProjectBuildGradle(once);

    expect(twice).toBe(once);
    expect(once).toContain(`url '${PANGLE_MAVEN_REPO_URL}'`);
    expect(once).toContain("includeGroup 'com.pangle.global'");
    expect(once).toContain(`url '${MINTEGRAL_MAVEN_REPO_URL}'`);
    expect(once).toContain("includeGroup 'com.mbridge.msdk.oversea'");
  });

  it('injects Meta, Pangle, AppLovin, and Mintegral Android adapter dependencies idempotently', () => {
    const once = configureAppBuildGradle(SAMPLE_APP_GRADLE);
    const twice = configureAppBuildGradle(once);

    expect(twice).toBe(once);
    for (const coordinate of ANDROID_MEDIATION_DEPENDENCIES) {
      expect(once).toContain(`implementation("${coordinate}")`);
    }
  });

  it('keeps Pangle and Mintegral Android resources from being stripped by shrinkResources', () => {
    const committedPangleKeepXml = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/res/raw/keep_pangle.xml'
      ),
      'utf8'
    );
    const committedMintegralKeepXml = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/res/raw/keep_mintegral.xml'
      ),
      'utf8'
    );

    expect(committedPangleKeepXml).toBe(PANGLE_KEEP_XML);
    expect(committedPangleKeepXml).toContain('tools:keep="@layout/tt_*');
    expect(committedMintegralKeepXml).toBe(MINTEGRAL_KEEP_XML);
    expect(committedMintegralKeepXml).toContain('tools:keep="@layout/mbridge*');
  });

  it('wires MainApplication and standalone Android privacy modules cleanly', () => {
    const once = configureMainApplication(SAMPLE_MAIN_APPLICATION);
    const twice = configureMainApplication(once);
    const ktPrivacy = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/java/com/ogabassey/store/BaciAdMobMediationPrivacy.kt'
      ),
      'utf8'
    );
    const ktDecoder = fs.readFileSync(
      path.resolve(
        __dirname,
        '../android/app/src/main/java/com/ogabassey/store/BaciAdMobGppDecoder.kt'
      ),
      'utf8'
    );

    expect(twice).toBe(once);
    expect(once).toContain('add(BaciAdMobMediationPrivacyPackage())');
    expect(once).toContain('configureBaciAdMobMediationPrivacy(this)');
    expect(ktPrivacy).toContain('AdSettings.setDataProcessingOptions');
    expect(ktPrivacy).toContain('AppLovinPrivacySettings.setDoNotSell');
    expect(ktPrivacy).toContain('PangleMediationAdapter.setPAConsent');
    expect(ktPrivacy).toContain('mBridgeSdk.setConsentStatus(context)');
    expect(ktPrivacy).toContain('mBridgeSdk.setDoNotTrackStatus(optedOut)');
    expect(ktDecoder).toContain('IABGPP_GppSID');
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

  it('wires AppDelegate and standalone iOS privacy modules alongside Sentry', () => {
    const withSentry = configureSentryAppDelegate(SAMPLE_APP_DELEGATE);
    const once = configureAppDelegate(withSentry);
    const twice = configureAppDelegate(once);
    const swiftPrivacy = fs.readFileSync(
      path.resolve(
        __dirname,
        '../ios/Ogabassey/BaciAdMobMediationPrivacy.swift'
      ),
      'utf8'
    );
    const pbxproj = fs.readFileSync(
      path.resolve(__dirname, '../ios/Ogabassey.xcodeproj/project.pbxproj'),
      'utf8'
    );

    expect(twice).toBe(once);
    expect(once.match(/configureBaciAdMobMediationTracking\(\)/g)).toHaveLength(
      1
    );
    expect(once).toContain(
      'RNSentrySDK.start(configureOptions: configureBaciSentryDiagnostics)'
    );
    expect(swiftPrivacy).toContain('if #unavailable(iOS 17.0)');
    expect(swiftPrivacy).toContain(
      'FBAdSettings.setAdvertiserTrackingEnabled(isAuthorized)'
    );
    expect(swiftPrivacy).toContain(
      'FBAdSettings.setDataProcessingOptions(["LDU"], country: 0, state: 0)'
    );
    expect(swiftPrivacy).toContain('ALPrivacySettings.setDoNotSell(optedOut)');
    expect(swiftPrivacy).toContain(
      'GADMediationAdapterPangle.setPAConsent(optedOut ? 0 : 1)'
    );
    expect(swiftPrivacy).toContain(
      'MTGSDK.sharedInstance().doNotTrackStatus = optedOut'
    );
    expect(pbxproj).toContain('BaciAdMobMediationPrivacy.swift in Sources');
    expect(pbxproj).toContain('BaciAdMobGppDecoder.swift in Sources');
  });
});
