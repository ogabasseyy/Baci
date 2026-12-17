import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import YAML from 'yaml';
import { verifyMainCiGreen } from './verify-main-ci-green.mjs';

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const GREEN_JOBS = {
  total_count: 3,
  jobs: [
    { name: 'Quality Gate', status: 'completed', conclusion: 'success' },
    { name: 'Build', status: 'completed', conclusion: 'success' },
    { name: 'CWV Runner Contracts', status: 'completed', conclusion: 'skipped' },
  ],
};
const response = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: async () => body });
const greenRun = (overrides = {}) => ({
  id: 101,
  run_number: 5,
  head_sha: SHA,
  event: 'push',
  head_branch: 'main',
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/ogabasseyy/Baci/actions/runs/101',
  ...overrides,
});

function mockFetch(runsBody, jobsById = { 101: GREEN_JOBS }) {
  const urls = [];
  return {
    urls,
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes('/actions/workflows/ci.yml/runs')) return response(runsBody);
      const id = url.match(/\/actions\/runs\/(\d+)\/jobs/)?.[1];
      return response(jobsById[id] ?? { total_count: 0, jobs: [] });
    },
  };
}

test('enforces strict SHA and GitHub API URL inputs through verifyMainCiGreen', async () => {
  const { urls, fetchImpl } = mockFetch({ total_count: 1, workflow_runs: [greenRun()] });
  const base = { fetchImpl, repository: 'ogabasseyy/Baci', targetSha: SHA, token: 'tok' };
  const ok = await verifyMainCiGreen({
    ...base,
    apiUrl: 'https://api.github.com/',
    expectedReleaseSha: SHA.toUpperCase(),
    targetSha: SHA.toUpperCase(),
  });
  assert.equal(ok.sha, SHA);
  assert.ok(urls[0].startsWith('https://api.github.com/repos/'));
  await assert.rejects(verifyMainCiGreen({ ...base, targetSha: 'abc' }), /invalid target SHA/);
  await assert.rejects(verifyMainCiGreen({ ...base, targetSha: '' }), /missing target SHA/);
  await assert.rejects(verifyMainCiGreen({ ...base, apiUrl: 'http://api.github.com' }), /invalid GitHub API URL/);
  await assert.rejects(verifyMainCiGreen({ ...base, apiUrl: 'https://user:pass@api.github.com' }), /invalid GitHub API URL/);
});

test('passes when main push CI Quality Gate run completed green with Build and Quality Gate', async () => {
  const { urls, fetchImpl } = mockFetch({
    total_count: 2,
    workflow_runs: [greenRun({ id: 99, run_number: 4, conclusion: 'failure' }), greenRun()],
  });
  const res = await verifyMainCiGreen({
    expectedReleaseSha: SHA, fetchImpl, repository: 'ogabasseyy/Baci', targetSha: SHA, token: 'tok',
  });
  assert.equal(res.runId, 101);
  assert.equal(res.sha, SHA);
  assert.match(urls[0], new RegExp(`/actions/workflows/ci\\.yml/runs\\?head_sha=${SHA}&event=push&branch=main&per_page=20$`));
  assert.match(urls[1], /\/actions\/runs\/101\/jobs\?filter=latest&per_page=100$/);
});

test('fails closed on missing, mismatched, non-push, non-main, in-progress, failed, or truncated runs', async () => {
  const base = { expectedReleaseSha: SHA, repository: 'ogabasseyy/Baci', targetSha: SHA, token: 'tok' };
  await assert.rejects(verifyMainCiGreen({ ...base, targetSha: OTHER_SHA, fetchImpl: async () => response({}) }), /does not match expected release SHA/);
  await assert.rejects(verifyMainCiGreen({ ...base, repository: 'bad/repo/name', fetchImpl: async () => response({}) }), /invalid GitHub repository/);
  await assert.rejects(verifyMainCiGreen({ ...base, token: '  ', fetchImpl: async () => response({}) }), /missing GitHub token/);
  await assert.rejects(verifyMainCiGreen({ ...base, fetchImpl: async () => response({}, { ok: false, status: 502 }) }), /status 502/);
  await assert.rejects(verifyMainCiGreen({ ...base, fetchImpl: async () => { throw new Error('timed out'); } }), /GitHub lookup failed: timed out/);

  for (const run of [
    null,
    greenRun({ status: 'in_progress', conclusion: null }),
    greenRun({ conclusion: 'failure' }),
    greenRun({ conclusion: 'cancelled' }),
    greenRun({ event: 'pull_request' }),
    greenRun({ head_branch: 'feature' }),
    greenRun({ head_sha: OTHER_SHA }),
  ]) {
    const { fetchImpl } = mockFetch({ total_count: run ? 1 : 0, workflow_runs: run ? [run] : [] });
    await assert.rejects(verifyMainCiGreen({ ...base, fetchImpl }), /no completed green CI Quality Gate push run/);
  }
  const truncatedRuns = mockFetch({ total_count: 5, workflow_runs: [greenRun({ conclusion: 'failure' })] });
  await assert.rejects(verifyMainCiGreen({ ...base, fetchImpl: truncatedRuns.fetchImpl }), /incomplete workflow runs response/);
});

test('fails closed on missing, truncated, or failing Quality Gate / Build / sibling jobs', async () => {
  const base = { repository: 'ogabasseyy/Baci', targetSha: SHA, token: 'tok' };
  const badJobPayloads = [
    [{ total_count: 0, jobs: [] }, /incomplete or empty jobs response/],
    [{ total_count: 5, jobs: GREEN_JOBS.jobs }, /incomplete or empty jobs response/],
    [{ total_count: 2, jobs: [GREEN_JOBS.jobs[0], { name: 'Build', status: 'in_progress', conclusion: null }] }, /did not pass|concluded/],
    [{ total_count: 2, jobs: [GREEN_JOBS.jobs[0], { name: 'Quality Gate - Lint', status: 'completed', conclusion: 'failure' }] }, /concluded failure/],
    [{ total_count: 1, jobs: [GREEN_JOBS.jobs[0]] }, /did not pass required job "Build"/],
    [{ total_count: 1, jobs: [GREEN_JOBS.jobs[1]] }, /did not pass required job "Quality Gate"/],
    [{ total_count: 2, jobs: [GREEN_JOBS.jobs[0], { name: 'Build', status: 'completed', conclusion: 'skipped' }] }, /did not pass required job "Build"/],
  ];
  for (const [payload, pattern] of badJobPayloads) {
    const { fetchImpl } = mockFetch({ total_count: 1, workflow_runs: [greenRun()] }, { 101: payload });
    await assert.rejects(verifyMainCiGreen({ ...base, fetchImpl }), pattern);
  }
});

test('CLI emits workflow error annotation and exits non-zero when env inputs are invalid', () => {
  const script = fileURLToPath(new URL('./verify-main-ci-green.mjs', import.meta.url));
  const res = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_REPOSITORY: 'ogabasseyy/Baci', TARGET_SHA: 'not-a-sha', GITHUB_TOKEN: 'tok' },
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /::error title=Main CI gate refused::invalid target SHA/);
});

test('deploy.yml wires verify-main-ci before VPS sync, migrations, and production publish without secrets', () => {
  const deploy = YAML.parse(readFileSync(new URL('../workflows/deploy.yml', import.meta.url), 'utf8'));
  const ciFilters = YAML.parse(readFileSync(new URL('../filters/ci.yml', import.meta.url), 'utf8'));
  const deployFilters = YAML.parse(readFileSync(new URL('../filters/deploy.yml', import.meta.url), 'utf8'));
  const ci = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8');

  assert.deepEqual(Object.keys(deploy.on), ['workflow_dispatch']);
  const gate = deploy.jobs['verify-main-ci'];
  assert.equal(gate['runs-on'], 'ubuntu-24.04');
  assert.equal(gate['timeout-minutes'], 5);
  assert.equal(gate.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(gate.permissions, { actions: 'read', contents: 'read' });
  assert.doesNotMatch(JSON.stringify(gate), /\bsecrets\./);

  const checkout = gate.steps.find((step) => String(step.uses).startsWith('actions/checkout@'));
  assert.equal(checkout.with['persist-credentials'], false);
  assert.match(checkout.with['sparse-checkout'], /\.github\/scripts\/verify-main-ci-green\.mjs/);

  const verifyStep = gate.steps.find((step) => step.run?.includes('verify-main-ci-green.mjs'));
  assert.equal(verifyStep.env.TARGET_SHA, '${{ github.sha }}');
  assert.equal(verifyStep.env.EXPECTED_RELEASE_SHA, '${{ inputs.expected_release_sha }}');
  assert.equal(verifyStep.env.GITHUB_TOKEN, '${{ github.token }}');

  for (const jobId of ['vps-worker-sync', 'db-migrations', 'deploy-production']) {
    assert.ok(deploy.jobs[jobId].needs.includes('verify-main-ci'), `${jobId} needs verify-main-ci`);
    assert.match(deploy.jobs[jobId].if, /needs\.verify-main-ci\.result == 'success'/, `${jobId} checks verify-main-ci`);
  }
  assert.ok(deploy.jobs['production-release-outcome'].needs.includes('verify-main-ci'));
  assert.ok(ciFilters.deploy_scripts.includes('.github/scripts/verify-main-ci-green.mjs'));
  assert.ok(ciFilters.deploy_scripts.includes('.github/scripts/verify-main-ci-green.test.mjs'));
  assert.ok(deployFilters.web.includes('.github/scripts/verify-main-ci-green.mjs'));
  assert.match(ci, /verify-main-ci-green\.test\.mjs/);
});
