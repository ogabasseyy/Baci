import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { privateRunnerRouteWithTrust } from './ci-private-runner-contract-utils.mjs';

const routes = {
  'checkout-browser': ['checkout-browser'],
  security: ['changes'],
  'dependency-review': ['private-dependency-review-unavailable'],
  codeql: ['private-unavailable'],
  'muse-review-selftest': ['selftest'],
  'semgrep-tripwire': ['tripwire'],
  actionlint: ['actionlint'],
  'admin-release-plan': ['report'],
  'link-checker': ['link-checker'],
};
const controls = [
  ['capability-gate-contract', 'gate-contract', 'pull_request_target'],
  ['capability-gate-contract', 'gate-attestation', 'push'],
  ['codex-draft-review', 'request-review', 'pull_request_target'],
  ['muse-code-review', 'muse-review', 'pull_request_target'],
  ['muse-comment-review', 'muse-comment-review', 'issue_comment'],
  ['review-first-ci-nudge', 'nudge', 'issue_comment'],
  ['review-first-ci-nudge', 'nudge', 'workflow_run'],
  ['review-first-ci-nudge', 'nudge', 'schedule'],
  ['gemini-code-review', 'gemini-review', 'pull_request'],
  ['gemini-code-review', 'gemini-review', 'issue_comment'],
];

function verify(file, job, role, event) {
  test(`${file} / ${job} / ${event} uses only the trusted ${role} route`, () => {
    const workflow = YAML.parse(readFileSync(`.github/workflows/${file}.yml`, 'utf8'));
    const scope = role.toUpperCase();
    const head = event === 'workflow_run'
      ? 'github.event.workflow_run.head_repository.full_name'
      : 'github.event.pull_request.head.repo.full_name';
    function route(overrides = {}) {
      return privateRunnerRouteWithTrust(workflow, job, {
        'github.repository': 'owner/repo',
        'github.event_name': event,
        'github.event.repository.private': true,
        'github.event.pull_request.head.repo.full_name': 'owner/repo',
        'github.event.workflow_run.head_repository.full_name': 'owner/repo',
        'github.ref': 'refs/heads/main',
        'vars.BACI_PRIVATE_CI_ENABLED': 'true',
        'vars.BACI_PRIVATE_CONTROL_ENABLED': 'true',
        'vars.BACI_PRIVATE_SCAN_ENABLED': 'true',
        ...overrides,
      });
    }
    assert.deepEqual(route(), ['self-hosted', 'Linux', 'X64', 'baci-private-' + role]);
    const blocked = [
      { 'github.event.repository.private': false },
      { 'github.event.repository.private': null },
      { 'github.event_name': 'merge_group' },
      { 'vars.BACI_PRIVATE_CI_ENABLED': 'false' },
      { [`vars.BACI_PRIVATE_${scope}_ENABLED`]: '' },
      { [`vars.BACI_PRIVATE_${scope}_ENABLED`]: 'false' },
    ];
    if (['pull_request', 'pull_request_target', 'workflow_run'].includes(event)) {
      blocked.push({ [head]: 'other/fork' }, { [head]: '' });
    }
    for (const override of blocked) {
      assert.match(route(override), /^ubuntu-(24\.04|latest)$/, JSON.stringify(override));
    }
    if (role === 'ci') {
      const jobConfig = workflow.jobs[job];
      const permissions = jobConfig.permissions ?? workflow.permissions;
      assert.ok(permissions && Object.values(permissions).every((value) => value === 'read'));
      assert.doesNotMatch(JSON.stringify([workflow.env, jobConfig]), /secrets\.(?!GITHUB_TOKEN\b)/);
    }
  });
}

for (const [file, jobs] of Object.entries(routes)) {
  for (const job of jobs) verify(file, job, 'ci', 'pull_request');
}
for (const [file, job, event] of controls) verify(file, job, 'control', event);
for (const job of ['semgrep', 'secrets-scan']) verify('security', job, 'scan', 'pull_request');

test('review helper ignores privileged pull request triggers on private control runners', () => {
  const nudge = YAML.parse(readFileSync('.github/workflows/review-first-ci-nudge.yml', 'utf8'));
  assert.doesNotMatch(nudge.jobs.nudge['runs-on'], /pull_request_target/);
});

test('browser workflow reuses the CI stage without an independent runner', () => {
  const browser = YAML.parse(readFileSync('.github/workflows/checkout-browser.yml', 'utf8'));
  assert.equal(browser.jobs.stage, undefined);
});
