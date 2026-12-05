# What the release from main uploaded. App Store Connect does not record a
# build's branch, so GitHub's history of release runs is asked.
require "json"
require "net/http"

RELEASE_WORKFLOW_FILE = "ios-release.yml"
NATIVE_RELEASE_JOB = "Build IPA & Submit to App Store Connect"
# The step of that workflow whose success means the build reached TestFlight.
RELEASE_UPLOAD_STEP = "Fastlane release"
OTA_CONFIRM_STEP = "Publish and confirm Expo production delivery"
NO_CHANGES_STEP = "Verified no Admin changes"
NATIVE_HOLD_CALLER = "validate-santa-holiday-native-hold"
NATIVE_HOLD_VERIFY_STEP = "Verify the approved squash and its changed files"
RELEASE_JOBS_PER_PAGE = 100
RELEASE_RUNS_PER_PAGE = 100
# How that workflow names a run's build: <major>.<minor>.<run number + offset>.
RELEASE_VERSION_LINE = /^  APP_VERSION_MAJOR_MINOR: '(\d+\.\d+)'/
RELEASE_OFFSET_LINE = /^  BUILD_NUMBER_BASE: '(\d+)'/

# Failures name the status and path only, never the token or the response body.
def github_api(path)
  uri = URI("https://api.github.com/repos/#{ENV.fetch('GITHUB_REPOSITORY')}/#{path}")
  request = Net::HTTP::Get.new(uri)
  request["Accept"] = "application/vnd.github+json"
  request["Authorization"] = "Bearer #{ENV.fetch('GITHUB_TOKEN')}"
  response = Net::HTTP.start(uri.host, uri.port, use_ssl: true) do |http|
    http.request(request)
  end
  UI.user_error!("GitHub returned #{response.code} for #{path}") unless response.code == "200"
  JSON.parse(response.body)
end

# One page of release runs, newest first.
def release_runs_page(page)
  query = "per_page=#{RELEASE_RUNS_PER_PAGE}&page=#{page}"
  github_api("actions/workflows/#{RELEASE_WORKFLOW_FILE}/runs?#{query}")
    .fetch("workflow_runs")
end

# The newest runs, where any release still going is.
def recent_release_runs
  release_runs_page(1)
end

# A push run (main or a release tag) submits its own build when it gets there.
# Manual runs never submit.
def release_run_active?(runs)
  runs.any? { |run| run["event"] == "push" && run["status"] != "completed" }
end

def main_push?(run)
  run["event"] == "push" && run["head_branch"] == "main"
end

# The latest release from main. The release workflow withholds anything older as
# stale, so only this run's build may be sent. Manual runs are left out, as a
# normal release leaves them on TestFlight. Older pages are read until a push to
# main with a native release turns up. An intentionally skipped native build
# does not supersede a pending TestFlight upload.
def latest_main_release_run(runs)
  page = 1
  until runs.empty?
    latest = runs.select { |run| main_push?(run) }
      .sort_by { |run| -run["run_number"] }
      .find { |run| !intentionally_skipped_native_release?(run) }
    return latest if latest

    page += 1
    runs = release_runs_page(page)
  end
  nil
end

def release_setting(workflow, line, name, run)
  workflow[line, 1] ||
    UI.user_error!("Could not read #{name} for release run #{run['run_number']}")
end

# The version and build number that run gave its upload. Both settings are read
# from the workflow as it stood at its commit. A push cannot override the
# number. Apple identifies these builds by version and number together.
def released_build(run)
  file = github_api("contents/.github/workflows/#{RELEASE_WORKFLOW_FILE}?ref=#{run['head_sha']}")
  workflow = file.fetch("content").unpack1("m")
  major_minor = release_setting(workflow, RELEASE_VERSION_LINE, "APP_VERSION_MAJOR_MINOR", run)
  offset = release_setting(workflow, RELEASE_OFFSET_LINE, "BUILD_NUMBER_BASE", run)
  number = (run["run_number"] + Integer(offset, 10)).to_s
  ["#{major_minor}.#{number}", number]
end

def release_jobs(run)
  @release_jobs_by_run ||= {}
  @release_jobs_by_run[run["id"]] ||= begin
    query = "actions/runs/#{run['id']}/jobs?filter=all&per_page=#{RELEASE_JOBS_PER_PAGE}"
    jobs = []
    page = 1
    loop do
      path = page == 1 ? query : "#{query}&page=#{page}"
      batch = github_api(path).fetch("jobs")
      jobs.concat(batch)
      break if batch.length < RELEASE_JOBS_PER_PAGE

      page += 1
    end
    jobs
  rescue StandardError
    warn "Could not confirm jobs for release run #{run['id']}"
    []
  end
end

def intentionally_skipped_native_release?(run)
  return false unless run["conclusion"] == "success"

  jobs = release_jobs(run)
  native_jobs = jobs.select { |job| job["name"] == NATIVE_RELEASE_JOB }
  native_jobs.any? &&
    native_jobs.all? { |job| job["conclusion"] == "skipped" } &&
    jobs.any? do |job|
      next false unless job["conclusion"] == "success"

      skip_steps = [OTA_CONFIRM_STEP, NO_CHANGES_STEP]
      # Match the reusable workflow's caller ID and verification step so edits
      # to the child job's display name do not invalidate historical receipts.
      if job["name"].to_s.start_with?("#{NATIVE_HOLD_CALLER} / ") &&
          run["run_attempt"].is_a?(Integer) &&
          job["run_attempt"] == run["run_attempt"]
        skip_steps << NATIVE_HOLD_VERIFY_STEP
      end
      job.fetch("steps", []).any? do |step|
        skip_steps.include?(step["name"]) && step["conclusion"] == "success"
      end
    end
end

# Every attempt: a failed re-run does not undo an earlier upload.
def run_uploaded?(run)
  release_jobs(run)
    .flat_map { |job| job.fetch("steps", []) }
    .any? { |step| step["name"] == RELEASE_UPLOAD_STEP && step["conclusion"] == "success" }
end
