package com.ogabassey.store

import android.app.Application
import android.content.res.Configuration

import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactPackage
import com.facebook.react.ReactHost
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        }
    )
  }

  override fun onCreate() {
    super.onCreate()
    DefaultNewArchitectureEntryPoint.releaseLevel = try {
      ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
    } catch (e: IllegalArgumentException) {
      ReleaseLevel.STABLE
    }
    configureBaciAdMobMediationPrivacy(this)
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}

// @generated begin baci-admob-mediation-kt
private const val BACI_GPP_BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

private enum class BaciGppDecodeState {
  OPTED_OUT,
  CONSENTED,
  NOT_APPLICABLE,
  CORRUPT,
}

private var baciMediationPrefsListener: android.content.SharedPreferences.OnSharedPreferenceChangeListener? = null
private var lastBaciUsPrivacyOptOut: Boolean? = null

private fun configureBaciAdMobMediationPrivacy(app: android.app.Application) {
  if (baciMediationPrefsListener != null) return
  @Suppress("DEPRECATION")
  val prefs = android.preference.PreferenceManager.getDefaultSharedPreferences(app)
  syncBaciAdMobMediationPrivacy(app, prefs)
  val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { sharedPrefs, key ->
    if (
      key != null &&
      (key == "gad_rdp" || key.startsWith("IAB") || key.startsWith("UMP_CoMo"))
    ) {
      syncBaciAdMobMediationPrivacy(app, sharedPrefs)
    }
  }
  baciMediationPrefsListener = listener
  prefs.registerOnSharedPreferenceChangeListener(listener)
}

private fun syncBaciAdMobMediationPrivacy(
  context: android.content.Context,
  prefs: android.content.SharedPreferences
) {
  val optedOut = resolveBaciUsPrivacyOptOut(prefs.all) ?: return
  if (lastBaciUsPrivacyOptOut == optedOut) return
  lastBaciUsPrivacyOptOut = optedOut
  if (optedOut) {
    com.facebook.ads.AdSettings.setDataProcessingOptions(arrayOf("LDU"), 0, 0)
  } else {
    com.facebook.ads.AdSettings.setDataProcessingOptions(emptyArray())
  }
  com.applovin.sdk.AppLovinPrivacySettings.setDoNotSell(optedOut, context)
  com.google.ads.mediation.pangle.PangleMediationAdapter.setPAConsent(
    if (optedOut) {
      com.bytedance.sdk.openadsdk.api.PAGConstant.PAGPAConsentType.PAG_PA_CONSENT_TYPE_NO_CONSENT
    } else {
      com.bytedance.sdk.openadsdk.api.PAGConstant.PAGPAConsentType.PAG_PA_CONSENT_TYPE_CONSENT
    }
  )
}

private fun resolveBaciUsPrivacyOptOut(entries: Map<String, *>): Boolean? {
  var explicitRdpDisabled = false
  when (val rdp = entries["gad_rdp"]) {
    is Boolean -> if (rdp) return true else explicitRdpDisabled = true
    is Number -> if (rdp.toInt() == 1) return true else if (rdp.toInt() == 0) explicitRdpDisabled = true
    is String -> if (rdp == "1" || rdp.equals("true", ignoreCase = true)) {
      return true
    } else if (rdp == "0" || rdp.equals("false", ignoreCase = true)) {
      explicitRdpDisabled = true
    }
  }

  val gppSid = entries["IABGPP_GppSID"] as? String
  val usApplicableSids = gppSid
    ?.split("_")
    ?.mapNotNull { it.trim().toIntOrNull() }
    ?.filter { it in 7..27 }
    ?.toSet()
    .orEmpty()

  if (usApplicableSids.isNotEmpty()) {
    val comoAdPersonalization = (entries["UMP_CoMoAdPersonalizationPurposeConsentStatus"] as? Number)?.toInt()
    val comoAdUserData = (entries["UMP_CoMoAdUserDataPurposeConsentStatus"] as? Number)?.toInt()
    if (comoAdPersonalization == 2 || comoAdUserData == 2) return true

    val gppState = decodeBaciUsGppOptOut(
      entries["IABGPP_HDR_GppString"] as? String,
      usApplicableSids
    )
    when (gppState) {
      BaciGppDecodeState.OPTED_OUT -> return true
      BaciGppDecodeState.CONSENTED -> return false
      BaciGppDecodeState.CORRUPT -> return null
      BaciGppDecodeState.NOT_APPLICABLE -> {
        if (comoAdPersonalization == 1 && (comoAdUserData == null || comoAdUserData == 1)) {
          return false
        }
      }
    }
  }

  val usPrivacy = entries["IABUSPrivacy_String"] as? String
  if (usPrivacy != null && usPrivacy.length >= 3) {
    when (usPrivacy[2]) {
      'Y', 'y' -> return true
      'N', 'n' -> return false
    }
  }

  return if (explicitRdpDisabled) false else null
}

private fun decodeBaciUsGppOptOut(
  gppString: String?,
  usApplicableSids: Set<Int>
): BaciGppDecodeState {
  if (gppString.isNullOrEmpty()) return BaciGppDecodeState.NOT_APPLICABLE
  val sections = gppString.split("~")
  if (sections.size <= 1) return BaciGppDecodeState.CORRUPT
  val headerIds = decodeBaciGppHeaderSectionIds(sections[0]) ?: return BaciGppDecodeState.CORRUPT
  if (sections.size != headerIds.size + 1) return BaciGppDecodeState.CORRUPT
  if (usApplicableSids.any { it !in headerIds }) return BaciGppDecodeState.CORRUPT

  var sawExplicitConsent = false
  var sawCorruptPayload = false

  for ((idx, sid) in headerIds.withIndex()) {
    if (sid !in usApplicableSids) continue
    when (decodeBaciUsGppSection(sid, sections[idx + 1])) {
      BaciGppDecodeState.OPTED_OUT -> return BaciGppDecodeState.OPTED_OUT
      BaciGppDecodeState.CONSENTED -> sawExplicitConsent = true
      BaciGppDecodeState.CORRUPT -> sawCorruptPayload = true
      BaciGppDecodeState.NOT_APPLICABLE -> Unit
    }
  }
  if (sawCorruptPayload) return BaciGppDecodeState.CORRUPT
  return if (sawExplicitConsent) BaciGppDecodeState.CONSENTED else BaciGppDecodeState.NOT_APPLICABLE
}

private fun decodeBaciUsGppSection(sid: Int, rawSection: String): BaciGppDecodeState {
  if (rawSection.isEmpty()) return BaciGppDecodeState.CORRUPT
  val segments = rawSection.split(".")
  val firstSegment = segments.firstOrNull() ?: return BaciGppDecodeState.CORRUPT
  if (firstSegment.isEmpty()) return BaciGppDecodeState.CORRUPT

  val firstField = readBaciGppBits(firstSegment, 0, 6)
  if (firstField < 0) return BaciGppDecodeState.CORRUPT

  val coreSegment: String
  val subSegments: List<String>
  val expectedSubTypes: List<Int>?
  val bitOffsets: List<Int>

  if (firstField == sid && (sid == 7 || sid in 24..27)) {
    val sectionVersion = readBaciGppBits(firstSegment, 6, 6)
    val subIds = decodeBaciGppFibonacciRange(firstSegment, 12) ?: return BaciGppDecodeState.CORRUPT
    val declaredSubs = subIds.filter { it != 0 }
    if (segments.size != 2 + declaredSubs.size || segments[1].isEmpty()) {
      return BaciGppDecodeState.CORRUPT
    }
    coreSegment = segments[1]
    subSegments = segments.drop(2)
    expectedSubTypes = declaredSubs
    if (sid == 7) {
      if (sectionVersion != 3 || 1 !in declaredSubs) return BaciGppDecodeState.CORRUPT
      if (readBaciGppBits(coreSegment, 0, 6) < 1 || readBaciGppBits(coreSegment, 10, 14) < 0) {
        return BaciGppDecodeState.CORRUPT
      }
      bitOffsets = listOf(8)
    } else {
      if (sectionVersion != 1) return BaciGppDecodeState.CORRUPT
      bitOffsets = listOf(16, 18)
    }
  } else {
    coreSegment = firstSegment
    subSegments = segments.drop(1)
    expectedSubTypes = null
    bitOffsets = when (sid) {
      7 -> if (firstField == 1 || firstField == 2) listOf(18, 20, 22) else return BaciGppDecodeState.CORRUPT
      8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23 ->
        if (firstField == 1) listOf(12, 14) else return BaciGppDecodeState.CORRUPT
      11, 18 -> if (firstField == 1) listOf(14, 16) else return BaciGppDecodeState.CORRUPT
      24, 25, 26, 27 ->
        if (firstField == 0 || firstField == 1) listOf(16, 18) else return BaciGppDecodeState.CORRUPT
      else -> return BaciGppDecodeState.NOT_APPLICABLE
    }
  }

  var sawOptOut = false
  var sawFieldCorruption = false
  for ((subIdx, sub) in subSegments.withIndex()) {
    if (sub.isEmpty()) {
      sawFieldCorruption = true
      continue
    }
    val subType = readBaciGppBits(sub, 0, 2)
    val expectedType = expectedSubTypes?.getOrNull(subIdx)
    if (subType < 0 || (expectedType != null && subType != expectedType)) {
      sawFieldCorruption = true
      continue
    }
    when (subType) {
      1 -> when (readBaciGppBits(sub, 2, 1)) {
        1 -> sawOptOut = true
        0 -> Unit
        else -> sawFieldCorruption = true
      }
      else -> if (expectedType == null) sawFieldCorruption = true
    }
  }

  var sawConsent = false
  for (offset in bitOffsets) {
    when (readBaciGppBits(coreSegment, offset, 2)) {
      1 -> sawOptOut = true
      2 -> sawConsent = true
      0 -> Unit
      else -> sawFieldCorruption = true
    }
  }

  if (sawOptOut) return BaciGppDecodeState.OPTED_OUT
  if (sawFieldCorruption) return BaciGppDecodeState.CORRUPT
  return if (sawConsent) BaciGppDecodeState.CONSENTED else BaciGppDecodeState.NOT_APPLICABLE
}

private fun decodeBaciGppHeaderSectionIds(headerPayload: String): List<Int>? {
  if (readBaciGppBits(headerPayload, 0, 6) != 3) return null
  if (readBaciGppBits(headerPayload, 6, 6) != 1) return null
  return decodeBaciGppFibonacciRange(headerPayload, 12)
}

private fun decodeBaciGppFibonacciRange(payload: String, startBit: Int): List<Int>? {
  val count = readBaciGppBits(payload, startBit, 12)
  if (count < 0 || count > 64) return null
  val cursor = intArrayOf(startBit + 12)
  var offset = 0
  val ids = mutableListOf<Int>()

  for (i in 0 until count) {
    val isRange = readBaciGppBits(payload, cursor[0], 1)
    if (isRange < 0) return null
    cursor[0] += 1
    if (isRange == 1) {
      val startDelta = readBaciFibonacciInt(payload, cursor)
      val endDelta = readBaciFibonacciInt(payload, cursor)
      if (startDelta <= 0 || endDelta <= 0 || endDelta > 64) return null
      val startId = offset + startDelta
      val endId = startId + endDelta
      offset = endId
      for (id in startId..endId) ids.add(id)
    } else {
      val delta = readBaciFibonacciInt(payload, cursor)
      if (delta <= 0) return null
      offset += delta
      ids.add(offset)
    }
  }
  return ids
}

private fun readBaciFibonacciInt(payload: String, cursor: IntArray): Int {
  var fibPrev = 1
  var fibCurr = 1
  var sum = 0
  var prevBit = 0
  for (step in 0 until 24) {
    val bit = readBaciGppBits(payload, cursor[0], 1)
    if (bit < 0) return -1
    cursor[0] += 1
    if (bit == 1 && prevBit == 1) return sum
    if (bit == 1) sum += fibCurr
    val next = fibPrev + fibCurr
    fibPrev = fibCurr
    fibCurr = next
    prevBit = bit
  }
  return -1
}

private fun readBaciGppBits(payload: String, bitOffset: Int, bitCount: Int): Int {
  var value = 0
  for (i in 0 until bitCount) {
    val bitIndex = bitOffset + i
    val charIndex = bitIndex / 6
    if (charIndex >= payload.length) return -1
    val sextet = BACI_GPP_BASE64URL.indexOf(payload[charIndex])
    if (sextet < 0) return -1
    val bit = (sextet shr (5 - (bitIndex % 6))) and 1
    value = (value shl 1) or bit
  }
  return value
}
// @generated end baci-admob-mediation-kt
