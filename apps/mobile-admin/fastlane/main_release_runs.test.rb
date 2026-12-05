require "minitest/autorun"
require_relative "main_release_runs"

class MainReleaseRunsTest < Minitest::Test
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
          { "name" => "ota-gate / publish", "conclusion" => "success" },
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
end
