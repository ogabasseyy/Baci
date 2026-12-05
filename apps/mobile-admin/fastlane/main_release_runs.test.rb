require "minitest/autorun"
require "yaml"
require_relative "main_release_runs"

class MainReleaseRunsTest < Minitest::Test
  def test_workflow_names_match_the_catch_up_contract
    workflows = File.expand_path("../../../.github/workflows", __dir__)
    native = File.read(File.join(workflows, RELEASE_WORKFLOW_FILE))
    ota = File.read(File.join(workflows, "admin-ota-gate.yml"))
    assert_match(/^    name: #{Regexp.escape(NATIVE_RELEASE_JOB)}$/, native)
    [OTA_CONFIRM_STEP, NO_CHANGES_STEP].each do |step|
      assert_match(/^      - name: #{Regexp.escape(step)}$/, ota)
    end
    hold_workflow = YAML.safe_load(native).fetch("jobs").fetch(NATIVE_HOLD_CALLER).fetch("uses")
    assert_equal "./.github/workflows/santa-holiday-native-hold.yml", hold_workflow
    hold = YAML.safe_load_file(File.join(workflows, File.basename(hold_workflow)))
      .fetch("jobs").fetch("verify")
    assert_includes hold.fetch("steps").map { |step| step["name"] }, NATIVE_HOLD_VERIFY_STEP
  end

  def github_api(path)
    @job_responses.fetch(path)
  end

  def main_run(id, conclusion)
    {
      "id" => id,
      "run_number" => id,
      "event" => "push",
      "head_branch" => "main",
      "conclusion" => conclusion,
      "status" => "completed"
    }
  end

  def test_ota_only_runs_do_not_hide_an_existing_native_release
    @job_responses = {
      "actions/runs/41/jobs?filter=all&per_page=100" => {
        "jobs" => [{ "name" => "Build IPA & Submit to App Store Connect", "conclusion" => "success" }]
      },
      "actions/runs/42/jobs?filter=all&per_page=100" => {
        "jobs" => [
          { "name" => "nested release job", "conclusion" => "success", "steps" => [
            { "name" => "Publish and confirm Expo production delivery", "conclusion" => "success" }
          ] },
          { "name" => "Build IPA & Submit to App Store Connect", "conclusion" => "skipped" }
        ]
      }
    }
    previous = main_run(41, "success")
    assert_equal previous, latest_main_release_run([main_run(42, "success"), previous])
  end

  def test_failed_native_run_preserves_the_stale_release_fence
    latest = main_run(42, "failure")
    assert_equal latest, latest_main_release_run([latest, main_run(41, "success")])
  end

  def test_verified_holiday_hold_does_not_hide_the_previous_upload
    previous = main_run(41, "success")
    held = main_run(42, "success").merge("run_attempt" => 1)
    @job_responses = {
      "actions/runs/41/jobs?filter=all&per_page=100" => {
        "jobs" => [{ "name" => NATIVE_RELEASE_JOB, "conclusion" => "success", "steps" => [
          { "name" => RELEASE_UPLOAD_STEP, "conclusion" => "success" }
        ] }]
      },
      "actions/runs/42/jobs?filter=all&per_page=100" => {
        "jobs" => [
          {
            "name" => "validate-santa-holiday-native-hold / Verify the exact",
            "run_attempt" => 1,
            "conclusion" => "success",
            "steps" => [{ "name" => "Verify the approved squash and its changed files", "conclusion" => "success" }]
          },
          { "name" => "ota-gate", "run_attempt" => 1, "conclusion" => "skipped" },
          { "name" => NATIVE_RELEASE_JOB, "run_attempt" => 1, "conclusion" => "skipped" }
        ]
      }
    }

    assert_equal previous, latest_main_release_run([held, previous])
    assert run_uploaded?(previous)

    verifier = @job_responses.fetch("actions/runs/42/jobs?filter=all&per_page=100").fetch("jobs").first
    verifier["name"] = "validate-santa-holiday-native-hold / Verify the exact #4682 native hold"
    @release_jobs_by_run = nil
    assert_equal previous, latest_main_release_run([held, previous])
  end

  def test_unverified_hold_keeps_the_latest_run_as_the_submission_fence
    latest = main_run(42, "success").merge("run_attempt" => 2)
    step = { "name" => "Verify the approved squash and its changed files", "conclusion" => "success" }
    verifier = {
      "name" => "validate-santa-holiday-native-hold / Verify the exact",
      "run_attempt" => 2,
      "conclusion" => "success",
      "steps" => [step]
    }
    skipped = { "name" => NATIVE_RELEASE_JOB, "run_attempt" => 2, "conclusion" => "skipped" }
    [
      [verifier.merge("name" => "unrelated job"), skipped],
      [verifier.merge("name" => "validate-santa-holiday-native-hold-other / Verify the exact"), skipped],
      [verifier.merge("run_attempt" => 1), skipped],
      [verifier.merge("conclusion" => "failure"), skipped],
      [verifier.merge("steps" => [step.merge("conclusion" => "skipped")]), skipped],
      [verifier, skipped.merge("conclusion" => "failure")],
      [verifier]
    ].each do |jobs|
      @release_jobs_by_run = nil
      @job_responses = { "actions/runs/42/jobs?filter=all&per_page=100" => { "jobs" => jobs } }
      assert_equal latest, latest_main_release_run([latest, main_run(41, "success")]), jobs.inspect
    end
  end

  def test_unchanged_release_does_not_hide_an_existing_native_upload
    @job_responses = {
      "actions/runs/41/jobs?filter=all&per_page=100" => {
        "jobs" => [{ "name" => "Build IPA & Submit to App Store Connect", "conclusion" => "success" }]
      },
      "actions/runs/42/jobs?filter=all&per_page=100" => {
        "jobs" => [
          { "name" => "nested release check", "conclusion" => "success", "steps" => [
            { "name" => "Verified no Admin changes", "conclusion" => "success" }
          ] },
          { "name" => "Build IPA & Submit to App Store Connect", "conclusion" => "skipped" }
        ]
      }
    }
    previous = main_run(41, "success")
    assert_equal previous, latest_main_release_run([main_run(42, "success"), previous])
  end

  def test_scan_includes_uploads_beyond_the_first_page
    @job_responses = {
      "actions/runs/42/jobs?filter=all&per_page=100" => { "jobs" => Array.new(100) { {} } },
      "actions/runs/42/jobs?filter=all&per_page=100&page=2" => {
        "jobs" => [{ "steps" => [{ "name" => "Fastlane release", "conclusion" => "success" }] }]
      }
    }
    assert run_uploaded?(main_run(42, "success"))
  end

  def test_jobs_lookup_failure_keeps_the_latest_run_and_withholds_submission
    @job_responses = {}
    latest = main_run(42, "success")
    assert_equal latest, latest_main_release_run([latest, main_run(41, "success")])
    refute run_uploaded?(latest)
  end

end
