import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ANDROID_MEDIATION_DEPENDENCIES,
  IOS_GOOGLE_MOBILE_ADS_SDK_VERSION,
  IOS_MEDIATION_PODS,
} from './withGoogleMobileAdsMediation';

interface PackageManifest {
  dependencies?: Record<string, string>;
  sdkVersions?: {
    android?: {
      googleMobileAds?: string;
    };
    ios?: {
      googleMobileAds?: string;
    };
  };
  version?: string;
}

function readManifest(manifestPath: string): PackageManifest {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest;
}

describe('Google Mobile Ads Android build compatibility', () => {
  it('pins the wrapper and mediation adapters compatible with play-services-ads 25.0.0 and GMA iOS 13.1.0', () => {
    const projectManifest = readManifest(
      path.resolve(__dirname, '..', 'package.json')
    );
    const installedManifest = readManifest(
      require.resolve('react-native-google-mobile-ads/package.json')
    );

    expect(
      projectManifest.dependencies?.['react-native-google-mobile-ads']
    ).toBe('16.3.4');
    expect(installedManifest.version).toBe('16.3.4');
    expect(installedManifest.sdkVersions?.android?.googleMobileAds).toBe(
      '25.0.0'
    );
    expect(installedManifest.sdkVersions?.ios?.googleMobileAds).toBe('13.1.0');
    expect(IOS_GOOGLE_MOBILE_ADS_SDK_VERSION).toBe('13.3.0');
    expect(ANDROID_MEDIATION_DEPENDENCIES).toEqual([
      'com.google.ads.mediation:facebook:6.21.0.1',
      'com.google.ads.mediation:pangle:7.9.1.1.0',
      'com.google.ads.mediation:applovin:13.6.1.0',
      'com.google.ads.mediation:mintegral:17.1.11.0',
    ]);
    expect(IOS_MEDIATION_PODS).toEqual([
      { name: 'GoogleMobileAdsMediationFacebook', version: '6.22.1.0' },
      { name: 'GoogleMobileAdsMediationPangle', version: '7.9.1.1.1' },
      { name: 'GoogleMobileAdsMediationAppLovin', version: '13.6.4.0' },
      { name: 'GoogleMobileAdsMediationMintegral', version: '8.1.3.1' },
    ]);
  });
});
