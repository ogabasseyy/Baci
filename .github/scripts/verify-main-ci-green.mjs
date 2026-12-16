#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA_PATTERN = /^[0-9a-f]{40}$/i;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_TIMEOUT_MS = 15_000;
const ALLOWED_JOB_CONCLUSIONS = new Set(['success', 'skipped']);

function required(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`missing ${label}`);
  }
  return value.trim();
}

function validateSha(value, label) {
  const normalized = required(value, label);
  if (!SHA_PATTERN.test(normalized)) {
    throw new Error(`invalid ${label}`);
  }
  return normalized.toLowerCase();
}

function safeApiUrl(value) {
  const url = new URL(value || 'https://api.github.com');
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('invalid GitHub API URL');
  }
  return url.href.replace(/\/$/, '');
}

async function githubJson(fetchImpl, url, token, timeoutMs) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'baci-verify-main-ci-green',
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'request error';
    throw new Error(`GitHub lookup failed: ${reason}`);
  }
  if (!response?.ok) {
    throw new Error(`GitHub lookup failed with status ${response?.status ?? 'unknown'}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error('invalid JSON response from GitHub API');
  }
}

function isGreenMainPushRun(run, sha) {
  return (
    Number.isSafeInteger(run?.id) &&
    run.id > 0 &&
    typeof run?.head_sha === 'string' &&
    run.head_sha.toLowerCase() === sha &&
    run.event === 'push' &&
    run.head_branch === 'main' &&
    run.status === 'completed' &&
    run.conclusion === 'success'
  );
}

function inspectRunJobs(jobsBody, runId) {
  if (
    !Array.isArray(jobsBody?.jobs) ||
    jobsBody.jobs.length === 0 ||
    (typeof jobsBody?.total_count === 'number' && jobsBody.total_count > jobsBody.jobs.length)
  ) {
    return `run ${runId} returned incomplete or empty jobs response`;
  }
  const nonCleanJob = jobsBody.jobs.find(
    (job) =>
      !job ||
      typeof job.name !== 'string' ||
      job.status !== 'completed' ||
      !ALLOWED_JOB_CONCLUSIONS.has(job.conclusion)
  );
  if (nonCleanJob) {
    return `run ${runId} job "${nonCleanJob?.name ?? 'unknown'}" concluded ${nonCleanJob?.conclusion ?? nonCleanJob?.status ?? 'unknown'}`;
  }
  for (const requiredName of ['Quality Gate', 'Build']) {
    const matching = jobsBody.jobs.filter((job) => job.name === requiredName);
    if (matching.length === 0 || matching.some((job) => job.conclusion !== 'success')) {
      return `run ${runId} did not pass required job "${requiredName}"`;
    }
  }
  return null;
}

/**
 * Verifies at least one completed green `CI Quality Gate` push run on `main`
 * exists for `targetSha` with `Quality Gate` and `Build` both succeeding.
 */
export async function verifyMainCiGreen({
  apiUrl,
  expectedReleaseSha,
  fetchImpl = globalThis.fetch,
  repository,
  targetSha,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  token,
}) {
  const repo = required(repository, 'GitHub repository');
  if (!REPOSITORY_PATTERN.test(repo)) {
    throw new Error('invalid GitHub repository');
  }
  const sha = validateSha(targetSha, 'target SHA');
  if (typeof expectedReleaseSha === 'string' && expectedReleaseSha.trim().length > 0) {
    const expected = validateSha(expectedReleaseSha, 'expected release SHA');
    if (expected !== sha) {
      throw new Error(`target SHA ${sha} does not match expected release SHA ${expected}`);
    }
  }
  const authToken = required(token, 'GitHub token');
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is unavailable');
  }
  const apiRoot = safeApiUrl(apiUrl);
  const runsUrl = `${apiRoot}/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&branch=main&per_page=20`;
  const runsBody = await githubJson(fetchImpl, runsUrl, authToken, timeoutMs);
  if (!Array.isArray(runsBody?.workflow_runs)) {
    throw new Error('invalid workflow runs response from GitHub API');
  }

  const candidates = runsBody.workflow_runs
    .filter((run) => isGreenMainPushRun(run, sha))
    .sort((a, b) => (b.run_number ?? 0) - (a.run_number ?? 0) || b.id - a.id);

  if (candidates.length === 0) {
    const truncated =
      typeof runsBody.total_count === 'number' &&
      runsBody.total_count > runsBody.workflow_runs.length;
    throw new Error(
      truncated
        ? `incomplete workflow runs response; no green CI Quality Gate push run found on main for ${sha}`
        : `no completed green CI Quality Gate push run found on main for ${sha}`
    );
  }

  const failures = [];
  for (const run of candidates) {
    const jobsUrl = `${apiRoot}/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`;
    const jobsBody = await githubJson(fetchImpl, jobsUrl, authToken, timeoutMs);
    const problem = inspectRunJobs(jobsBody, run.id);
    if (!problem) {
      return { repository: repo, runId: run.id, runUrl: run.html_url ?? null, sha };
    }
    failures.push(problem);
  }

  throw new Error(`CI Quality Gate push run on main failed verification for ${sha}: ${failures.join('; ')}`);
}

function escapeWorkflowCommand(value) {
  return String(value).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

async function main() {
  try {
    const result = await verifyMainCiGreen({
      apiUrl: process.env.GITHUB_API_URL,
      expectedReleaseSha: process.env.EXPECTED_RELEASE_SHA,
      repository: process.env.GITHUB_REPOSITORY,
      targetSha: process.env.TARGET_SHA || process.env.GITHUB_SHA,
      token: process.env.GITHUB_TOKEN,
    });
    console.log(
      `Verified green CI Quality Gate push run ${result.runId} on main for ${result.sha}.`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown CI gate error';
    console.error(`::error title=Main CI gate refused::${escapeWorkflowCommand(message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
