require "minitest/autorun"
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
