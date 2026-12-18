// Contract: the Review-first CI nudge workflow (which events wake it, what it may touch).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateExpression } from './expression.mjs';
import YAML from 'yaml';
import { ci, nudge, read } from './workflow-contract-support.mjs';

describe('the nudge workflow', () => {
  const job = nudge.jobs.nudge;
  const run = (context) => Boolean(evaluateExpression(job.if, { 'vars.BACI_REVIEW_FIRST_CI': 'on', ...context }));
  const comment = (login, body, association = 'NONE', isPullRequest = true) => ({
    'github.event_name': 'issue_comment',
    'github.event.action': 'created',
    'github.event.issue.pull_request': isPullRequest ? 'x' : null,
    'github.event.comment.user.login': login,
    'github.event.comment.body': body,
    'github.event.comment.author_association': association,
  });

  it('listens to exactly the events it handles', () => {
    assert.deepEqual(Object.keys(nudge.on).sort(), ['issue_comment', 'schedule', 'workflow_dispatch', 'workflow_run']);
    assert.deepEqual(nudge.on.issue_comment.types, ['created', 'edited']);
    assert.deepEqual(nudge.on.workflow_run.workflows, ['CI Quality Gate', 'Review ready signal']);
    assert.equal(ci.name, 'CI Quality Gate');
    assert.equal(nudge.on.pull_request_target, undefined);
    assert.deepEqual(nudge.on.schedule, [{ cron: '7,22,37,52 * * * *' }]);
  });

  it('does nothing while the switch is off', () => {
    assert.equal(run({ 'github.event_name': 'schedule', 'vars.BACI_REVIEW_FIRST_CI': undefined }), false);
    assert.equal(run({ 'github.event_name': 'schedule' }), true);
    assert.equal(run({ 'github.event_name': 'schedule', 'vars.BACI_REVIEW_FIRST_CI': 'pilot' }), true);
  });

  it('wakes up for Codex comments on pull requests only', () => {
    assert.equal(run(comment('chatgpt-codex-connector[bot]', '"status":"completed"')), true);
    assert.equal(run(comment('chatgpt-codex-connector[bot]', '"status":"completed"', 'NONE', false)), false);
    assert.equal(run(comment('github-actions[bot]', 'Muse review')), false);
    assert.equal(run(comment('ogabasseyy', 'looks good')), false);
  });

  it('wakes for an in-place verdict even after a ready PR ages out of the sweep', () => {
    const edited = (login, body) => ({ ...comment(login, body, 'OWNER'), 'github.event.action': 'edited' });
    const codex = 'chatgpt-codex-connector[bot]';
    assert.equal(run(edited(codex, '{"code_review":{"status":"completed"}}')), true);
    assert.equal(run(edited(codex, '{"code_review":{"status":"running"}}')), false);
    assert.equal(run(edited('someone', '{"code_review":{"status":"completed"}}')), false);
    assert.equal(run(edited('ogabasseyy', '/ci-now')), false);
  });

  it('accepts /ci-now only from the owner, members and collaborators', () => {
    assert.equal(run(comment('ogabasseyy', '/ci-now', 'OWNER')), true);
    assert.equal(run(comment('someone', '/ci-now', 'COLLABORATOR')), true);
    assert.equal(run(comment('someone', '/ci-now', 'NONE')), false);
    assert.equal(run(comment('someone', '/ci-now', 'CONTRIBUTOR')), false);
  });

  it('receives ready and label events through an unprivileged signal without executing PR code', () => {
    const signal = YAML.parse(read('ci-review-ready.yml'));
    assert.equal(signal.name, 'Review ready signal');
    assert.deepEqual(signal.on, { pull_request: { branches: ['main'], types: ['ready_for_review', 'labeled'] } });
    assert.deepEqual(signal.permissions, {});
    assert.deepEqual(Object.keys(signal.jobs), ['signal']);
    const job = signal.jobs.signal;
    assert.equal(job.permissions, undefined);
    assert.deepEqual(job.steps, [{ run: 'echo "Review status changed"' }]);
    assert.equal(job['runs-on'], 'ubuntu-24.04');
    const wake = (action, label = '', overrides = {}) => Boolean(evaluateExpression(job.if, {
      'github.repository': 'o/r', 'github.event.pull_request.head.repo.full_name': 'o/r',
      'github.event.pull_request.draft': false, 'github.event.action': action,
      'github.event.label.name': label, 'vars.BACI_REVIEW_FIRST_CI': 'on', ...overrides,
    }));
    assert.equal(wake('ready_for_review'), true);
    assert.equal(wake('labeled', 'ci-now'), true);
    assert.equal(wake('labeled', 'review-first-ci'), true);
    assert.equal(wake('labeled', 'bug'), false);
    assert.equal(wake('labeled', 'ci-now', { 'github.event.pull_request.draft': true }), false);
    assert.equal(wake('ready_for_review', '', { 'github.event.pull_request.head.repo.full_name': 'fork/r' }), false);
    assert.equal(wake('ready_for_review', '', { 'vars.BACI_REVIEW_FIRST_CI': 'off' }), false);
  });

  it('wakes up when a CI run finishes successfully, including after a failed job was re-run', () => {
    const finished = (event, conclusion, attempt = 1) => ({ 'github.event_name': 'workflow_run', 'github.event.workflow_run.event': event, 'github.event.workflow_run.conclusion': conclusion, 'github.event.workflow_run.run_attempt': attempt });
    assert.equal(run(finished('pull_request', 'success')), true);
    assert.equal(run(finished('pull_request', 'failure')), false);
    assert.equal(run(finished('push', 'success')), false);
    // a flaky quick job re-run by hand finishes as attempt 2 or 3: the nudge must still hear about it
    assert.equal(run(finished('pull_request', 'success', 2)), true);
  });

  it('only wakes up for Codex comments that can change the verdict (a finished review or a clean receipt)', () => {
    const body = (text) => comment('chatgpt-codex-connector[bot]', text);
    assert.equal(run(body('<!-- x --> {"status":"completed"} -->')), true);
    assert.equal(run(body("Codex Review: Didn't find any major issues.")), true);
    assert.equal(run(body('<!-- x --> {"status":"running"} -->')), false);
  });

  it('never runs pull-request code and only gets the permissions it needs', () => {
    assert.deepEqual(job.permissions, { actions: 'write', contents: 'read', issues: 'write', 'pull-requests': 'read', statuses: 'write' });
    assert.equal(nudge.permissions && Object.keys(nudge.permissions).length, 0);
    const checkout = job.steps.find((step) => String(step.uses).startsWith('actions/checkout@'));
    assert.match(checkout.uses, /@[0-9a-f]{40}/);
    assert.equal(checkout.with.ref, 'refs/heads/main');
    assert.equal(checkout.with['persist-credentials'], false);
    assert.equal(checkout.with['sparse-checkout'], '.github/scripts/review-first-ci');
    const text = read('review-first-ci-nudge.yml');
    assert.ok(job['runs-on'].includes('github.event.workflow_run.head_repository.full_name == github.repository'));
    const withoutRoute = text.replace('    runs-on: ' + job['runs-on'], '');
    assert.doesNotMatch(withoutRoute, /github\.event\.(pull_request|workflow_run)\.head/);
    assert.doesNotMatch(text, /pull_request_target/);
    assert.doesNotMatch(text, /github\.head_ref/);
    assert.doesNotMatch(text, /\$\{\{\s*github\.event\.(comment|issue)\.(body|title)/);
  });

  it('serialises work per pull request and runs the nudge script', () => {
    assert.match(nudge.concurrency.group, /review-first-ci-nudge/);
    assert.equal(nudge.concurrency['cancel-in-progress'], false);
    const step = job.steps.find((candidate) => candidate.run?.includes('nudge-cli.mjs'));
    assert.ok(step);
    assert.equal(step.env.GITHUB_TOKEN, '${{ github.token }}');
  });
});
