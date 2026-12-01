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

private var baciMediationPrefsListener: android.content.SharedPreferences.OnSharedPreferenceChangeListener? = null
private var lastBaciUsPrivacyOptOut: Boolean? = null

private fun configureBaciAdMobMediationPrivacy(app: android.app.Application) {
  if (baciMediationPrefsListener != null) return
  val prefs = app.getSharedPreferences("${app.packageName}_preferences", android.content.Context.MODE_PRIVATE)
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

private enum class BaciGppDecodeState {
  OPTED_OUT,
  CONSENTED,
  NOT_APPLICABLE,
  CORRUPT,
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

  val usPrivacy = entries["IABUSPrivacy_String"] as? String
  if (usPrivacy != null && usPrivacy.length >= 3) {
    when (usPrivacy[2]) {
      'Y', 'y' -> return true
      'N', 'n' -> return false
    }
  }

  val gppSid = entries["IABGPP_GppSID"] as? String
    ?: return if (explicitRdpDisabled) false else null
  val sids = gppSid.split("_").mapNotNull { it.trim().toIntOrNull() }
  if (sids.none { it in 7..27 }) {
    return if (explicitRdpDisabled) false else null
  }

  val comoAdPersonalization = (entries["UMP_CoMoAdPersonalizationPurposeConsentStatus"] as? Number)?.toInt()
  val comoAdUserData = (entries["UMP_CoMoAdUserDataPurposeConsentStatus"] as? Number)?.toInt()
  if (comoAdPersonalization == 2 || comoAdUserData == 2) return true

  val gppState = decodeBaciUsGppOptOut(entries["IABGPP_HDR_GppString"] as? String, sids)
  return when (gppState) {
    BaciGppDecodeState.OPTED_OUT -> true
    BaciGppDecodeState.CONSENTED -> false
    BaciGppDecodeState.CORRUPT -> null
    BaciGppDecodeState.NOT_APPLICABLE -> {
      if (comoAdPersonalization == 1 && (comoAdUserData == null || comoAdUserData == 1)) {
        false
      } else if (explicitRdpDisabled) {
        false
      } else {
        null
      }
    }
  }
}

private fun decodeBaciUsGppOptOut(gppString: String?, sids: List<Int>): BaciGppDecodeState {
  if (gppString.isNullOrEmpty()) return BaciGppDecodeState.NOT_APPLICABLE
  val sections = gppString.split("~")
  if (sections.size <= 1) return BaciGppDecodeState.CORRUPT
  var sawExplicitConsent = false
  var sawCorruptPayload = false

  for ((idx, sid) in sids.withIndex()) {
    val bitOffsets = when (sid) {
      7 -> listOf(18, 20, 22)
      8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23 -> listOf(12, 14)
      11, 18 -> listOf(14, 16)
      24, 25, 26, 27 -> listOf(16, 18)
      else -> emptyList()
    }
    if (bitOffsets.isEmpty()) continue
    val payload = sections.getOrNull(idx + 1)?.substringBefore(".")
    if (payload.isNullOrEmpty()) {
      sawCorruptPayload = true
      continue
    }
    for (offset in bitOffsets) {
      when (readBaciGppBits(payload, offset, 2)) {
        1 -> return BaciGppDecodeState.OPTED_OUT
        2 -> sawExplicitConsent = true
        0 -> Unit
        else -> sawCorruptPayload = true
      }
    }
  }
  if (sawCorruptPayload) return BaciGppDecodeState.CORRUPT
  return if (sawExplicitConsent) BaciGppDecodeState.CONSENTED else BaciGppDecodeState.NOT_APPLICABLE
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
