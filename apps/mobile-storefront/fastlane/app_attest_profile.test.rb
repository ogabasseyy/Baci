require "tmpdir"

BUNDLE_ID = "com.ogabassey.app"
require_relative "app_attest_profile"

module UI
  def self.user_error!(message) = raise ArgumentError, message
  def self.success(_message) = nil
end

module Spaceship
  module ConnectAPI
    module BundleIdCapability
      module Type
        APP_ATTEST = "APP_ATTEST"
      end
    end

    module BundleId
      def self.find(bundle_id)
        raise "Unexpected bundle ID: #{bundle_id}" unless bundle_id == BUNDLE_ID

        @bundle ||= Struct.new(:get_capabilities) do
          def create_capability(type)
            get_capabilities << Struct.new(:capability_type).new(type)
          end
        end.new([])
      end
    end
  end
end

module Match
  module Utils
    def self.environment_variable_name_profile_path(**_options) = "QA_SIGNING_PROFILE_PATH"
  end
end

module FastlaneCore
  module ProvisioningProfile
    class << self
      attr_accessor :profile
    end

    def self.parse(path)
      raise "Unexpected signing profile path" unless path == "fixture.mobileprovision"

      profile
    end
  end
end

class SigningLaneFixture
  public :refresh_storefront_app_attest_profile!

  attr_reader :calls

  def initialize(current, replacement)
    @calls = []
    @current = current
    @replacement = replacement
  end

  def match(**options)
    calls << options
    FastlaneCore::ProvisioningProfile.profile = options[:readonly] ? @current : @replacement
  end
  def asc_api_key = { fixture: true }
end

def expect_signing_error(message)
  yield
  raise "Expected signing validation to reject: #{message}"
rescue ArgumentError => error
  raise unless error.message.include?(message)
end

Dir.mktmpdir("ogabassey-signing-test") do |clone|
  ENV.update("OGABASSEY_MATCH_STAGING_CLONE" => clone, "MATCH_PASSWORD" => "fixture-only",
             "QA_SIGNING_PROFILE_PATH" => "fixture.mobileprovision")
  entitlements = {
    "application-identifier" => "6QLNK7TXM3.#{BUNDLE_ID}",
    "com.apple.developer.devicecheck.appattest-environment" => "production",
    "aps-environment" => "production"
  }
  profile = { "Entitlements" => entitlements, "ExpirationDate" => Time.now + 86_400 }
  stale = profile.merge("Entitlements" => entitlements.reject { |key, _| key.include?("appattest") })
  lane = SigningLaneFixture.new(stale, profile)
  lane.refresh_storefront_app_attest_profile!
  raise "Missing certificate and profile preflight" unless lane.calls.first[:readonly]
  raise "Unexpected signing target" unless lane.calls.last.values_at(:app_identifier, :git_url, :force) == [BUNDLE_ID, File.realpath(clone), true]
  raise "Profile maintenance must disable certificate renewal" unless lane.calls.last[:renew_expired_certs] == false

  capability_already_present = SigningLaneFixture.new(stale, profile)
  capability_already_present.refresh_storefront_app_attest_profile!
  raise "Stale profile was not replaced" unless capability_already_present.calls.last[:force]
  raise "Existing App Attest capability was added again" unless Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID).get_capabilities.size == 1

  ready = SigningLaneFixture.new(profile, nil)
  ready.refresh_storefront_app_attest_profile!
  raise "Regenerated an already valid profile" unless ready.calls.size == 1

  # Apple's App Store profile provides the two allowed App Attest environments.
  app_store_entitlements = entitlements.merge(
    "com.apple.developer.devicecheck.appattest-environment" => %w[development production]
  )
  app_store_profile = profile.merge("Entitlements" => app_store_entitlements)
  issued = SigningLaneFixture.new(stale, app_store_profile)
  issued.refresh_storefront_app_attest_profile!
  raise "Apple's signed App Attest allowlist was not accepted" unless issued.calls.last[:force]

  development_only = app_store_profile.merge(
    "Entitlements" => app_store_entitlements.merge(
      "com.apple.developer.devicecheck.appattest-environment" => ["development"]
    )
  )
  development_lane = SigningLaneFixture.new(stale, development_only)
  expect_signing_error("lacks the Ogabassey production signing entitlements") do
    development_lane.refresh_storefront_app_attest_profile!
  end

  near_expiry = profile.merge("ExpirationDate" => Time.now + 60)
  expiring_lane = SigningLaneFixture.new(near_expiry, profile)
  expiring_lane.refresh_storefront_app_attest_profile!
  raise "Profile must remain valid through the release" unless expiring_lane.calls.last[:force]

  capabilities = Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID).get_capabilities
  capabilities.clear
  disabled_lane = SigningLaneFixture.new(profile, profile)
  disabled_lane.refresh_storefront_app_attest_profile!
  raise "Renewal must reenable live App Attest" unless capabilities.size == 1 && disabled_lane.calls.last[:force]

  invalid_profiles = entitlements.keys.flat_map do |key|
    [entitlements.reject { |field, _value| field == key }, entitlements.merge(key => "invalid")]
      .map { |invalid| profile.merge("Entitlements" => invalid) }
  end
  invalid_profiles << profile.reject { |key, _| key == "Entitlements" }
  invalid_profiles << profile.merge("ExpirationDate" => Time.now - 1)
  invalid_profiles.each do |invalid|
    invalid_lane = SigningLaneFixture.new(stale, invalid)
    expect_signing_error("lacks the Ogabassey production signing entitlements") { invalid_lane.refresh_storefront_app_attest_profile! }
  end
  raise "App Attest was enabled twice" unless Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID).get_capabilities.size == 1

  ENV["MATCH_PASSWORD"] = ""
  expect_signing_error("The signing repository passphrase is required") { lane.refresh_storefront_app_attest_profile! }
  ENV["MATCH_PASSWORD"] = "fixture-only"
  ENV.delete("QA_SIGNING_PROFILE_PATH")
  expect_signing_error("Fastlane did not report a path") { lane.refresh_storefront_app_attest_profile! }
  ENV.delete("OGABASSEY_MATCH_STAGING_CLONE")
  expect_signing_error("A local signing repository clone is required") { lane.refresh_storefront_app_attest_profile! }
end

puts "Ogabassey signing verified the expected team, bundle, App Attest and APNs entitlements"
