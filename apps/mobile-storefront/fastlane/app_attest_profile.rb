require "time"

OGABASSEY_MINIMUM_PROFILE_LIFETIME_SECONDS = 2 * 60 * 60

def refresh_storefront_app_attest_profile!
  signing_clone = ENV["OGABASSEY_MATCH_STAGING_CLONE"].to_s
  UI.user_error!("A local signing repository clone is required") unless File.directory?(signing_clone)
  UI.user_error!("The signing repository passphrase is required") if ENV["MATCH_PASSWORD"].to_s.empty?

  api_key = asc_api_key
  signing_options = {
    type: "appstore",
    app_identifier: BUNDLE_ID,
    git_url: File.realpath(signing_clone),
    api_key: api_key
  }
  profile_ready = lambda do
    profile_path = ENV[Match::Utils.environment_variable_name_profile_path(
      app_identifier: BUNDLE_ID, type: "appstore", platform: "ios"
    )].to_s
    UI.user_error!("Fastlane did not report a path for the installed signing profile") if profile_path.empty?

    profile = FastlaneCore::ProvisioningProfile.parse(profile_path)
    entitlements = profile.is_a?(Hash) ? profile["Entitlements"] : nil
    expires_at = profile.is_a?(Hash) ? profile["ExpirationDate"] : nil
    entitlements.is_a?(Hash) && expires_at.respond_to?(:to_time) &&
      expires_at.to_time > Time.now + OGABASSEY_MINIMUM_PROFILE_LIFETIME_SECONDS &&
      entitlements["application-identifier"] == "6QLNK7TXM3.#{BUNDLE_ID}" &&
      Array(entitlements["com.apple.developer.devicecheck.appattest-environment"]).include?("production") &&
      entitlements["aps-environment"] == "production"
  end

  match(**signing_options, readonly: true)
  bundle = Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID)
  UI.user_error!("The Ogabassey bundle ID was not found in App Store Connect") unless bundle

  app_attest = Spaceship::ConnectAPI::BundleIdCapability::Type::APP_ATTEST
  capability_enabled = bundle.get_capabilities.any? { |capability| capability.capability_type == app_attest }
  if capability_enabled && profile_ready.call
    UI.success("The current Ogabassey App Store profile already has production entitlements")
    return
  end
  bundle.create_capability(app_attest) unless capability_enabled

  match(
    **signing_options,
    git_full_name: "Baci Signing",
    git_user_email: "actions@users.noreply.github.com",
    readonly: false,
    renew_expired_certs: false,
    force: true,
    skip_docs: true
  )

  unless profile_ready.call
    UI.user_error!("The refreshed profile lacks the Ogabassey production signing entitlements or sufficient validity")
  end
  UI.success("Verified Ogabassey's App Store signing profile and production entitlements")
end
