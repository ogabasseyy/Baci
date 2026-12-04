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
  match(**signing_options, readonly: true, skip_provisioning_profiles: true)

  bundle = Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID)
  UI.user_error!("The Ogabassey bundle ID was not found in App Store Connect") unless bundle

  app_attest = Spaceship::ConnectAPI::BundleIdCapability::Type::APP_ATTEST
  unless bundle.get_capabilities.any? { |capability| capability.capability_type == app_attest }
    bundle.create_capability(app_attest)
  end

  match(
    **signing_options,
    git_full_name: "Baci Signing",
    git_user_email: "actions@users.noreply.github.com",
    readonly: false,
    force: true,
    skip_docs: true
  )

  profile_path = ENV[Match::Utils.environment_variable_name_profile_path(
    app_identifier: BUNDLE_ID, type: "appstore", platform: "ios"
  )].to_s
  UI.user_error!("Fastlane did not report a path for the refreshed signing profile") if profile_path.empty?
  entitlements = FastlaneCore::ProvisioningProfile.parse(profile_path).fetch("Entitlements")
  unless entitlements["application-identifier"] == "6QLNK7TXM3.#{BUNDLE_ID}" &&
         entitlements["com.apple.developer.devicecheck.appattest-environment"] == "production" &&
         entitlements["aps-environment"] == "production"
    UI.user_error!("The refreshed profile lacks the Ogabassey production signing entitlements")
  end
  UI.success("Verified Ogabassey's App Store signing profile and production entitlements")
end
