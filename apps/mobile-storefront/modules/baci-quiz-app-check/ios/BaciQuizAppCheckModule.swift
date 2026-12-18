import ExpoModulesCore
import FirebaseAppCheck
import FirebaseCore
import Foundation

public final class BaciQuizAppCheckModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BaciQuizAppCheck")
    AsyncFunction("getLimitedUseToken") { () async throws -> String in
      return try await Self.getLimitedUseToken()
    }
  }

  @MainActor private static var appAttest: AppAttestProvider?

  @MainActor private static func getLimitedUseToken() async throws -> String {
    // Some storefront profiles deliberately omit Firebase configuration.
    if FirebaseApp.app() == nil {
      guard let plist = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist"),
            let options = FirebaseOptions(contentsOfFile: plist) else {
        throw NSError(
          domain: "BaciQuizAppCheck", code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Quiz App Check requires a valid GoogleService-Info.plist."]
        )
      }
      FirebaseApp.configure(options: options)
    }
    if appAttest == nil, let app = FirebaseApp.app() {
      appAttest = AppAttestProvider(app: app)
    }
    guard let provider = appAttest else {
      throw NSError(
        domain: "BaciQuizAppCheck", code: 2,
        userInfo: [NSLocalizedDescriptionKey: "Quiz App Check could not initialize the Firebase App Attest provider."]
      )
    }
    return try await provider.getLimitedUseToken().token
  }
}
