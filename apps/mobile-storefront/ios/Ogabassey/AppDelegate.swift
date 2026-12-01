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

  let usApplicableSids: Set<Int>
  if let gppSid = defaults.string(forKey: "IABGPP_GppSID") {
    usApplicableSids = Set(
      gppSid
        .split(separator: "_")
        .compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
        .filter { (7...27).contains($0) }
    )
  } else {
    usApplicableSids = []
  }

  if !usApplicableSids.isEmpty {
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
      usApplicableSids: usApplicableSids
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
    }
  }

  if let usPrivacy = defaults.string(forKey: "IABUSPrivacy_String"),
     usPrivacy.count >= 3 {
    let flag = usPrivacy[usPrivacy.index(usPrivacy.startIndex, offsetBy: 2)]
    if flag == "Y" || flag == "y" { return true }
    if flag == "N" || flag == "n" { return false }
  }

  return explicitRdpDisabled ? false : nil
}

private func decodeBaciUsGppOptOut(
  gppString: String?,
  usApplicableSids: Set<Int>
) -> BaciGppDecodeState {
  guard let gppString, !gppString.isEmpty else { return .notApplicable }
  let sections = gppString.split(separator: "~", omittingEmptySubsequences: false)
  guard sections.count > 1 else { return .corrupt }
  let headerChars = Array(sections[0])
  guard let headerIds = decodeBaciGppHeaderSectionIds(headerChars),
        sections.count == headerIds.count + 1,
        usApplicableSids.allSatisfy({ headerIds.contains($0) }) else {
    return .corrupt
  }

  var sawExplicitConsent = false
  var sawCorruptPayload = false

  for (idx, sid) in headerIds.enumerated() where usApplicableSids.contains(sid) {
    switch decodeBaciUsGppSection(sid: sid, rawSection: String(sections[idx + 1])) {
    case .optedOut:
      return .optedOut
    case .consented:
      sawExplicitConsent = true
    case .corrupt:
      sawCorruptPayload = true
    case .notApplicable:
      break
    }
  }
  if sawCorruptPayload { return .corrupt }
  return sawExplicitConsent ? .consented : .notApplicable
}

private func decodeBaciUsGppSection(sid: Int, rawSection: String) -> BaciGppDecodeState {
  guard !rawSection.isEmpty else { return .corrupt }
  let segments = rawSection.split(separator: ".", omittingEmptySubsequences: false)
  guard let firstSub = segments.first, !firstSub.isEmpty else { return .corrupt }
  let firstChars = Array(firstSub)
  let firstField = readBaciGppBits(firstChars, 0, 6)
  guard firstField >= 0 else { return .corrupt }

  let coreChars: [Character]
  let subSegments: [Substring]
  let expectedSubTypes: [Int]?
  let bitOffsets: [Int]

  if firstField == sid && (sid == 7 || (24...27).contains(sid)) {
    let sectionVersion = readBaciGppBits(firstChars, 6, 6)
    guard let subIds = decodeBaciGppFibonacciRange(firstChars, startBit: 12) else {
      return .corrupt
    }
    let declaredSubs = subIds.filter { $0 != 0 }
    guard segments.count == 2 + declaredSubs.count, !segments[1].isEmpty else {
      return .corrupt
    }
    coreChars = Array(segments[1])
    subSegments = Array(segments.dropFirst(2))
    expectedSubTypes = declaredSubs
    if sid == 7 {
      guard sectionVersion == 3,
            declaredSubs.contains(1),
            readBaciGppBits(coreChars, 0, 6) >= 1,
            readBaciGppBits(coreChars, 10, 14) >= 0 else {
        return .corrupt
      }
      bitOffsets = [8]
    } else {
      guard sectionVersion == 1 else { return .corrupt }
      bitOffsets = [16, 18]
    }
  } else {
    coreChars = firstChars
    subSegments = Array(segments.dropFirst(1))
    expectedSubTypes = nil
    switch sid {
    case 7:
      guard firstField == 1 || firstField == 2 else { return .corrupt }
      bitOffsets = [18, 20, 22]
    case 8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23:
      guard firstField == 1 else { return .corrupt }
      bitOffsets = [12, 14]
    case 11, 18:
      guard firstField == 1 else { return .corrupt }
      bitOffsets = [14, 16]
    case 24, 25, 26, 27:
      guard firstField == 0 || firstField == 1 else { return .corrupt }
      bitOffsets = [16, 18]
    default:
      return .notApplicable
    }
  }

  var sawOptOut = false
  var sawFieldCorruption = false
  for (subIdx, sub) in subSegments.enumerated() {
    if sub.isEmpty {
      sawFieldCorruption = true
      continue
    }
    let subChars = Array(sub)
    let subType = readBaciGppBits(subChars, 0, 2)
    let expectedType = expectedSubTypes?[subIdx]
    if subType < 0 || (expectedType != nil && subType != expectedType) {
      sawFieldCorruption = true
      continue
    }
    switch subType {
    case 1:
      switch readBaciGppBits(subChars, 2, 1) {
      case 1:
        sawOptOut = true
      case 0:
        break
      default:
        sawFieldCorruption = true
      }
    default:
      if expectedType == nil {
        sawFieldCorruption = true
      }
    }
  }

  var sawConsent = false
  for offset in bitOffsets {
    switch readBaciGppBits(coreChars, offset, 2) {
    case 1:
      sawOptOut = true
    case 2:
      sawConsent = true
    case 0:
      break
    default:
      sawFieldCorruption = true
    }
  }

  if sawOptOut { return .optedOut }
  if sawFieldCorruption { return .corrupt }
  return sawConsent ? .consented : .notApplicable
}

private func decodeBaciGppHeaderSectionIds(_ headerChars: [Character]) -> [Int]? {
  guard readBaciGppBits(headerChars, 0, 6) == 3,
        readBaciGppBits(headerChars, 6, 6) == 1 else {
    return nil
  }
  return decodeBaciGppFibonacciRange(headerChars, startBit: 12)
}

private func decodeBaciGppFibonacciRange(_ chars: [Character], startBit: Int) -> [Int]? {
  let count = readBaciGppBits(chars, startBit, 12)
  guard count >= 0 && count <= 64 else { return nil }
  var cursor = startBit + 12
  var offset = 0
  var ids: [Int] = []

  for _ in 0..<count {
    let isRange = readBaciGppBits(chars, cursor, 1)
    guard isRange >= 0 else { return nil }
    cursor += 1
    if isRange == 1 {
      let startDelta = readBaciFibonacciInt(chars, cursor: &cursor)
      let endDelta = readBaciFibonacciInt(chars, cursor: &cursor)
      guard startDelta > 0, endDelta > 0, endDelta <= 64 else { return nil }
      let startId = offset + startDelta
      let endId = startId + endDelta
      offset = endId
      for id in startId...endId { ids.append(id) }
    } else {
      let delta = readBaciFibonacciInt(chars, cursor: &cursor)
      guard delta > 0 else { return nil }
      offset += delta
      ids.append(offset)
    }
  }
  return ids
}

private func readBaciFibonacciInt(_ chars: [Character], cursor: inout Int) -> Int {
  var fibPrev = 1
  var fibCurr = 1
  var sum = 0
  var prevBit = 0
  for _ in 0..<24 {
    let bit = readBaciGppBits(chars, cursor, 1)
    guard bit >= 0 else { return -1 }
    cursor += 1
    if bit == 1 && prevBit == 1 { return sum }
    if bit == 1 { sum += fibCurr }
    let next = fibPrev + fibCurr
    fibPrev = fibCurr
    fibCurr = next
    prevBit = bit
  }
  return -1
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
