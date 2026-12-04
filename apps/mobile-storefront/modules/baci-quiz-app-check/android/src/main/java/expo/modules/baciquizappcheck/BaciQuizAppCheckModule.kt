package expo.modules.baciquizappcheck

import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BaciQuizAppCheckModule : Module() {
  private val appCheck by lazy {
    FirebaseAppCheck.getInstance().apply {
      installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance(), false)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("BaciQuizAppCheck")
    AsyncFunction("getLimitedUseToken") { promise: Promise ->
      try {
        FirebaseApp.getInstance()
      } catch (_: IllegalStateException) {
        promise.reject(
          "QUIZ_ATTESTATION_UNAVAILABLE",
          "Quiz App Check requires a configured default Firebase app.",
          null
        )
        return@AsyncFunction
      }
      appCheck.limitedUseAppCheckToken
        .addOnSuccessListener { result -> promise.resolve(result.token) }
        .addOnFailureListener { error -> promise.reject("QUIZ_ATTESTATION_UNAVAILABLE", "Play Integrity attestation failed", error) }
    }
  }
}
