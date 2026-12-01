// @generated begin baci-admob-mediation-imports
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
// @generated end baci-admob-mediation-imports
internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    // The window is created and React Native is started by `SceneDelegate` under the
    // scene-based life cycle (required by the iOS 27 SDK).
    configureBaciAdMobMediationTracking()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  // Extension point for config-plugins

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

// @generated begin baci-admob-mediation
private let baciGppBase64Url = Array(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
)
private var didConfigureBaciAdMobMediationTracking = false
private var lastBaciUsPrivacyOptOut: Bool?

private func configureBaciAdMobMediationTracking() {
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

private enum BaciGppDecodeState {
  case optedOut
  case consented
  case notApplicable
  case corrupt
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
}

private func resolveBaciUsPrivacyOptOut(defaults: UserDefaults) -> Bool? {
  var explicitRdpDisabled = false
  if let rdpObj = defaults.object(forKey: "gad_rdp") {
    if let flag = rdpObj as? Bool {
      if flag { return true }
      explicitRdpDisabled = true
    } else if let num = rdpObj as? NSNumber {
      if num.intValue == 1 { return true }
      if num.intValue == 0 { explicitRdpDisabled = true }
    } else if let str = rdpObj as? String {
      if str == "1" || str.lowercased() == "true" { return true }
      if str == "0" || str.lowercased() == "false" { explicitRdpDisabled = true }
    }
  }

  if let usPrivacy = defaults.string(forKey: "IABUSPrivacy_String"),
     usPrivacy.count >= 3 {
    let flag = usPrivacy[usPrivacy.index(usPrivacy.startIndex, offsetBy: 2)]
    if flag == "Y" || flag == "y" { return true }
    if flag == "N" || flag == "n" { return false }
  }

  guard let gppSid = defaults.string(forKey: "IABGPP_GppSID") else {
    return explicitRdpDisabled ? false : nil
  }
  let sids = gppSid
    .split(separator: "_")
    .compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
  guard sids.contains(where: { (7...27).contains($0) }) else {
    return explicitRdpDisabled ? false : nil
  }

  let adPersonalization = (defaults.object(
    forKey: "UMP_CoMoAdPersonalizationPurposeConsentStatus"
  ) as? NSNumber)?.intValue
  let adUserData = (defaults.object(
    forKey: "UMP_CoMoAdUserDataPurposeConsentStatus"
  ) as? NSNumber)?.intValue
  if adPersonalization == 2 || adUserData == 2 {
    return true
  }

  let gppState = decodeBaciUsGppOptOut(
    gppString: defaults.string(forKey: "IABGPP_HDR_GppString"),
    sids: sids
  )
  switch gppState {
  case .optedOut:
    return true
  case .consented:
    return false
  case .corrupt:
    return nil
  case .notApplicable:
    if adPersonalization == 1 && (adUserData == nil || adUserData == 1) {
      return false
    }
    return explicitRdpDisabled ? false : nil
  }
}

private func decodeBaciUsGppOptOut(gppString: String?, sids: [Int]) -> BaciGppDecodeState {
  guard let gppString, !gppString.isEmpty else { return .notApplicable }
  let sections = gppString.split(separator: "~", omittingEmptySubsequences: false)
  guard sections.count > 1 else { return .corrupt }
  var sawExplicitConsent = false
  var sawCorruptPayload = false

  for (idx, sid) in sids.enumerated() {
    let bitOffsets: [Int]
    switch sid {
    case 7:
      bitOffsets = [18, 20, 22]
    case 8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23:
      bitOffsets = [12, 14]
    case 11, 18:
      bitOffsets = [14, 16]
    case 24, 25, 26, 27:
      bitOffsets = [16, 18]
    default:
      bitOffsets = []
    }
    guard !bitOffsets.isEmpty else { continue }
    guard idx + 1 < sections.count else {
      sawCorruptPayload = true
      continue
    }
    let rawSection = sections[idx + 1]
    let payload = Array(rawSection.split(separator: ".").first ?? "")
    if payload.isEmpty {
      sawCorruptPayload = true
      continue
    }
    for offset in bitOffsets {
      switch readBaciGppBits(payload, offset, 2) {
      case 1:
        return .optedOut
      case 2:
        sawExplicitConsent = true
      case 0:
        break
      default:
        sawCorruptPayload = true
      }
    }
  }
  if sawCorruptPayload { return .corrupt }
  return sawExplicitConsent ? .consented : .notApplicable
}

private func readBaciGppBits(_ payload: [Character], _ bitOffset: Int, _ bitCount: Int) -> Int {
  var value = 0
  for i in 0..<bitCount {
    let bitIndex = bitOffset + i
    let charIndex = bitIndex / 6
    guard charIndex < payload.count,
          let sextet = baciGppBase64Url.firstIndex(of: payload[charIndex]) else {
      return -1
    }
    let bit = (sextet >> (5 - (bitIndex % 6))) & 1
    value = (value << 1) | bit
  }
  return value
}
// @generated end baci-admob-mediation
