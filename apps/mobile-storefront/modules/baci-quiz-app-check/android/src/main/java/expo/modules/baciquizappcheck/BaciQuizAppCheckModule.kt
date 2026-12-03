package expo.modules.baciquizappcheck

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
      appCheck.limitedUseAppCheckToken
        .addOnSuccessListener { result -> promise.resolve(result.token) }
        .addOnFailureListener { error -> promise.reject("QUIZ_ATTESTATION_UNAVAILABLE", "Play Integrity attestation failed", error) }
    }
  }
}
