package com.ogabassey.store

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import com.applovin.sdk.AppLovinPrivacySettings
import com.bytedance.sdk.openadsdk.api.PAGConstant
import com.facebook.ads.AdSettings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.google.ads.mediation.pangle.PangleMediationAdapter
import com.mbridge.msdk.out.MBridgeSDKFactory

private var baciMediationPrefsListener: SharedPreferences.OnSharedPreferenceChangeListener? = null
private var lastBaciUsPrivacyOptOut: Boolean? = null

internal class BaciAdMobMediationPrivacyPackage : ReactPackage {
  override fun createNativeModules(
    reactContext: ReactApplicationContext
  ): List<NativeModule> = listOf(BaciAdMobMediationPrivacyModule(reactContext))

  override fun createViewManagers(
    reactContext: ReactApplicationContext
  ): List<ViewManager<*, *>> = emptyList()
}

internal class BaciAdMobMediationPrivacyModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {
  override fun getName(): String = "BaciAdMobMediationPrivacy"

  @ReactMethod
  fun syncAfterAdsInitialize(promise: Promise) {
    try {
      val appContext = reactApplicationContext.applicationContext
      val prefs = appContext.getSharedPreferences(
        "${appContext.packageName}_preferences",
        Context.MODE_PRIVATE
      )
      syncBaciAdMobMediationPrivacy(appContext, prefs, forceMintegralSync = true)
      promise.resolve(null)
    } catch (err: Throwable) {
      promise.reject("BACI_MEDIATION_PRIVACY_SYNC_ERROR", err)
    }
  }
}

@Synchronized
internal fun configureBaciAdMobMediationPrivacy(app: Application) {
  if (baciMediationPrefsListener != null) return
  // Matches AndroidX PreferenceManager.getDefaultSharedPreferencesName(context),
  // which is the SharedPreferences file Google's Android UMP SDK writes IABGPP_*, IABTCF_*, and gad_rdp to.
  val prefs = app.getSharedPreferences("${app.packageName}_preferences", Context.MODE_PRIVATE)
  syncBaciAdMobMediationPrivacy(app, prefs, forceMintegralSync = false)
  val listener = SharedPreferences.OnSharedPreferenceChangeListener { sharedPrefs, key ->
    if (
      key != null &&
      (key == "gad_rdp" || key.startsWith("IAB") || key.startsWith("UMP_CoMo"))
    ) {
      syncBaciAdMobMediationPrivacy(app, sharedPrefs, forceMintegralSync = false)
    }
  }
  baciMediationPrefsListener = listener
  prefs.registerOnSharedPreferenceChangeListener(listener)
}

@Synchronized
private fun syncBaciAdMobMediationPrivacy(
  context: Context,
  prefs: SharedPreferences,
  forceMintegralSync: Boolean
) {
  val mBridgeSdk = MBridgeSDKFactory.getMBridgeSDK()
  if (prefs.contains("IABTCF_gdprApplies") || prefs.contains("IABTCF_TCString")) {
    // Mintegral SDK 17.1.11 exposes single-arg setConsentStatus(Context), which switches
    // authoritycontroller into IAB TCF mode and reads IABTCF_gdprApplies/TCString/VendorConsents
    // directly from SharedPreferences (matching upstream adapter 17.1.61.1+).
    mBridgeSdk.setConsentStatus(context)
  }
  val optedOut = resolveBaciUsPrivacyOptOut(prefs.all) ?: return
  if (forceMintegralSync) {
    // Google's Android Mintegral guide requires setDoNotTrackStatus after MobileAds.initialize()
    // and before loading ads; re-apply unconditionally once GMA initialization completes.
    mBridgeSdk.setDoNotTrackStatus(optedOut)
  }
  if (lastBaciUsPrivacyOptOut == optedOut) return
  lastBaciUsPrivacyOptOut = optedOut
  if (optedOut) {
    AdSettings.setDataProcessingOptions(arrayOf("LDU"), 0, 0)
  } else {
    AdSettings.setDataProcessingOptions(emptyArray())
  }
  AppLovinPrivacySettings.setDoNotSell(optedOut, context)
  PangleMediationAdapter.setPAConsent(
    if (optedOut) {
      PAGConstant.PAGPAConsentType.PAG_PA_CONSENT_TYPE_NO_CONSENT
    } else {
      PAGConstant.PAGPAConsentType.PAG_PA_CONSENT_TYPE_CONSENT
    }
  )
  if (!forceMintegralSync) {
    mBridgeSdk.setDoNotTrackStatus(optedOut)
  }
}
