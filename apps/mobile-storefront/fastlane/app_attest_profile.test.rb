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
      attr_accessor :entitlements
    end

    def self.parse(path)
      raise "Unexpected signing profile path" unless path == "fixture.mobileprovision"

      { "Entitlements" => entitlements }
    end
  end
end

class SigningLaneFixture
  public :refresh_storefront_app_attest_profile!

  attr_reader :calls

  def initialize
    @calls = []
  end

  def match(**options) = calls << options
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
  profile = {
    "application-identifier" => "6QLNK7TXM3.#{BUNDLE_ID}",
    "com.apple.developer.devicecheck.appattest-environment" => "production",
    "aps-environment" => "production"
  }
  lane = SigningLaneFixture.new
  FastlaneCore::ProvisioningProfile.entitlements = profile
  lane.refresh_storefront_app_attest_profile!
  raise "Missing certificate preflight" unless lane.calls.first.values_at(:readonly, :skip_provisioning_profiles) == [true, true]
  raise "Unexpected signing target" unless lane.calls.last.values_at(:app_identifier, :git_url, :force) == [BUNDLE_ID, File.realpath(clone), true]

  profile.keys.each do |key|
    [profile.reject { |field, _value| field == key }, profile.merge(key => "invalid")].each do |invalid|
      FastlaneCore::ProvisioningProfile.entitlements = invalid
      expect_signing_error("lacks the Ogabassey production signing entitlements") { lane.refresh_storefront_app_attest_profile! }
    end
  end
  raise "App Attest was enabled twice" unless Spaceship::ConnectAPI::BundleId.find(BUNDLE_ID).get_capabilities.size == 1

  ENV.delete("QA_SIGNING_PROFILE_PATH")
  expect_signing_error("Fastlane did not report a path") { lane.refresh_storefront_app_attest_profile! }
  ENV.delete("OGABASSEY_MATCH_STAGING_CLONE")
  expect_signing_error("A local signing repository clone is required") { lane.refresh_storefront_app_attest_profile! }
end

puts "Ogabassey signing verified the expected team, bundle, App Attest and APNs entitlements"
