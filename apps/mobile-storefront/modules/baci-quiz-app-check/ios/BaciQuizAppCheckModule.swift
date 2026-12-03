import ExpoModulesCore
import FirebaseAppCheck
import FirebaseCore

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
    if FirebaseApp.app() == nil,
       let plist = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist"),
       let options = FirebaseOptions(contentsOfFile: plist) {
      FirebaseApp.configure(options: options)
    }
    if appAttest == nil, let app = FirebaseApp.app() {
      appAttest = AppAttestProvider(app: app)
    }
    guard let provider = appAttest else {
      throw NSError(domain: "BaciQuizAppCheck", code: 1)
    }
    return try await provider.getLimitedUseToken().token
  }
}
