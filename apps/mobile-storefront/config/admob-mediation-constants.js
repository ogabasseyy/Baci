const PANGLE_MAVEN_REPO_URL =
  'https://artifact.bytedance.com/repository/pangle';
const MINTEGRAL_MAVEN_REPO_URL =
  'https://dl-maven-android.mintegral.com/repository/mbridge_android_sdk_oversea';

const ANDROID_MEDIATION_REPOSITORIES = [
  { url: PANGLE_MAVEN_REPO_URL, includeGroup: 'com.pangle.global' },
  { url: MINTEGRAL_MAVEN_REPO_URL, includeGroup: 'com.mbridge.msdk.oversea' },
];

// Pinned <= play-services-ads 25.0.0 for RN Kotlin 2.1 compatibility.
// Rollout gate: keep Mintegral unmapped in AdMob Mediation Groups (dormant)
// until Mintegral issues Ogabassey's publisher seller records and they are
// live at https://ogabassey.com/app-ads.txt (apps/web/src/app/app-ads.txt/route.ts).
const ANDROID_MEDIATION_DEPENDENCIES = [
  'com.google.ads.mediation:facebook:6.21.0.1',
  'com.google.ads.mediation:pangle:7.9.1.1.0',
  'com.google.ads.mediation:applovin:13.6.1.0',
  'com.google.ads.mediation:mintegral:17.1.11.0',
];

// Overridden via $RNGoogleMobileAdsSDKVersion because Meta >= 6.21.1.1,
// Pangle >= 7.9.1.1.1, and Mintegral 8.1.3.1 (required to forward TFUA/COPPA
// on iOS) declare Google-Mobile-Ads-SDK ~> 13.3, while Android uses 25.0.0.
const IOS_GOOGLE_MOBILE_ADS_SDK_VERSION = '13.3.0';

const IOS_MEDIATION_PODS = [
  { name: 'GoogleMobileAdsMediationFacebook', version: '6.22.1.0' },
  { name: 'GoogleMobileAdsMediationPangle', version: '7.9.1.1.1' },
  { name: 'GoogleMobileAdsMediationAppLovin', version: '13.6.4.0' },
  { name: 'GoogleMobileAdsMediationMintegral', version: '8.1.3.1' },
];

const PANGLE_KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@layout/tt_*,@drawable/tt_*,@mipmap/tt_*,@string/tt_*,@color/tt_*,@dimen/tt_*,@style/tt_*,@id/tt_*,@anim/tt_*,@raw/tt_*" />
`;

const MINTEGRAL_KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@layout/mbridge*,@drawable/mbridge*,@mipmap/mbridge*,@string/mbridge*,@color/mbridge*,@dimen/mbridge*,@style/mbridge*,@id/mbridge*,@anim/mbridge*,@raw/mbridge*" />
`;

module.exports = {
  ANDROID_MEDIATION_DEPENDENCIES,
  ANDROID_MEDIATION_REPOSITORIES,
  IOS_GOOGLE_MOBILE_ADS_SDK_VERSION,
  IOS_MEDIATION_PODS,
  MINTEGRAL_KEEP_XML,
  MINTEGRAL_MAVEN_REPO_URL,
  PANGLE_KEEP_XML,
  PANGLE_MAVEN_REPO_URL,
};
