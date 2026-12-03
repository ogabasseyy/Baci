import Foundation
import UIKit
#if canImport(AppTrackingTransparency)
import AppTrackingTransparency
#endif
#if canImport(FBAudienceNetwork)
import FBAudienceNetwork
#endif
#if canImport(AppLovinSDK)
import AppLovinSDK
#endif
#if canImport(PangleAdapter)
import PangleAdapter
#endif
#if canImport(MTGSDK)
import MTGSDK
#endif

private var didConfigureBaciAdMobMediationTracking = false
private var lastBaciUsPrivacyOptOut: Bool?

func configureBaciAdMobMediationTracking() {
  guard !didConfigureBaciAdMobMediationTracking else { return }
  didConfigureBaciAdMobMediationTracking = true
  syncBaciMetaAudienceNetworkTracking()
  syncBaciUsPrivacyMediationSettings()
  NotificationCenter.default.addObserver(
    forName: UIApplication.didBecomeActiveNotification,
    object: nil,
    queue: .main
  ) { _ in
    syncBaciMetaAudienceNetworkTracking()
    syncBaciUsPrivacyMediationSettings()
  }
  NotificationCenter.default.addObserver(
    forName: UserDefaults.didChangeNotification,
    object: UserDefaults.standard,
    queue: .main
  ) { _ in
    syncBaciUsPrivacyMediationSettings()
  }
}

private func syncBaciMetaAudienceNetworkTracking() {
#if canImport(AppTrackingTransparency) && canImport(FBAudienceNetwork)
  if #unavailable(iOS 17.0) {
    let isAuthorized = ATTrackingManager.trackingAuthorizationStatus == .authorized
    FBAdSettings.setAdvertiserTrackingEnabled(isAuthorized)
  }
#endif
}

private func syncBaciUsPrivacyMediationSettings() {
  guard let optedOut = resolveBaciUsPrivacyOptOut(defaults: .standard) else {
    return
  }
  guard lastBaciUsPrivacyOptOut != optedOut else { return }
  lastBaciUsPrivacyOptOut = optedOut
#if canImport(FBAudienceNetwork)
  if optedOut {
    FBAdSettings.setDataProcessingOptions(["LDU"], country: 0, state: 0)
  } else {
    FBAdSettings.setDataProcessingOptions([])
  }
#endif
#if canImport(AppLovinSDK)
  ALPrivacySettings.setDoNotSell(optedOut)
#endif
#if canImport(PangleAdapter)
  GADMediationAdapterPangle.setPAConsent(optedOut ? 0 : 1)
#endif
#if canImport(MTGSDK)
  // MintegralAdSDK 8.1.3 reads EU IABTCF_* keys natively via MTGIABTCFConsent;
  // only US-state opt-out requires explicit doNotTrackStatus forwarding.
  MTGSDK.sharedInstance().doNotTrackStatus = optedOut
#endif
}
