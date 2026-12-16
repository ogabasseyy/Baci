import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMergeReadiness } from './safe-pr-merge.mjs';

const HEAD_SHA = 'e448acbcd6e2404472ddb301cf5a2ceccef3a8d6';

function validSnapshot() {
  return {
    pr: {
      number: 4916,
      state: 'OPEN',
      isDraft: false,
      headRefOid: HEAD_SHA,
      baseRefName: 'main',
    },
    compare: {
      status: 'ahead',
      behind_by: 0,
    },
    checkRuns: [
      { id: 1, name: 'Build', status: 'completed', conclusion: 'success' },
      {
        id: 2,
        name: 'Quality Gate',
        status: 'completed',
        conclusion: 'success',
      },
      {
        id: 3,
        name: 'Semgrep SAST',
        status: 'completed',
        conclusion: 'success',
      },
    ],
    unresolvedThreads: [],
    threadsTruncated: false,
    issueComments: [
      {
        author: 'chatgpt-codex-connector[bot]',
        body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {"code_review":{"commit_sha":"${HEAD_SHA}","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"}} -->`,
      },
    ],
  };
}

test('approves a non-draft, up-to-date PR with all required checks green, threads resolved, and Codex clean', () => {
  const verdict = evaluateMergeReadiness(validSnapshot());
  assert.equal(verdict.ok, true, verdict.reasons.join('; '));
  assert.deepEqual(verdict.reasons, []);
});

test('refuses draft or non-open pull requests', () => {
  const draft = validSnapshot();
  draft.pr.isDraft = true;
  assert.equal(evaluateMergeReadiness(draft).ok, false);
  assert.match(evaluateMergeReadiness(draft).reasons.join(' '), /draft/i);

  const closed = validSnapshot();
  closed.pr.state = 'CLOSED';
  assert.equal(evaluateMergeReadiness(closed).ok, false);
});

test('refuses branches behind base branch (strict status-check equivalent)', () => {
  const behind = validSnapshot();
  behind.compare = { status: 'behind', behind_by: 2 };
  const verdict = evaluateMergeReadiness(behind);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reasons.join(' '), /behind main by 2/i);
});

test('refuses when any required check is missing, in-progress, or failed, using latest check-run id', () => {
  const missingBuild = validSnapshot();
  missingBuild.checkRuns = missingBuild.checkRuns.filter(
    (c) => c.name !== 'Build'
  );
  assert.equal(evaluateMergeReadiness(missingBuild).ok, false);
  assert.match(evaluateMergeReadiness(missingBuild).reasons.join(' '), /Build/);

  const rerunPassed = validSnapshot();
  rerunPassed.checkRuns = [
    { id: 10, name: 'Build', status: 'completed', conclusion: 'failure' },
    { id: 11, name: 'Build', status: 'completed', conclusion: 'success' },
    {
      id: 12,
      name: 'Quality Gate',
      status: 'completed',
      conclusion: 'success',
    },
    {
      id: 13,
      name: 'Semgrep SAST',
      status: 'completed',
      conclusion: 'success',
    },
  ];
  assert.equal(evaluateMergeReadiness(rerunPassed).ok, true);

  const rerunFailed = validSnapshot();
  rerunFailed.checkRuns = [
    { id: 10, name: 'Build', status: 'completed', conclusion: 'success' },
    { id: 14, name: 'Build', status: 'completed', conclusion: 'failure' },
    {
      id: 12,
      name: 'Quality Gate',
      status: 'completed',
      conclusion: 'success',
    },
    {
      id: 13,
      name: 'Semgrep SAST',
      status: 'completed',
      conclusion: 'success',
    },
  ];
  assert.equal(evaluateMergeReadiness(rerunFailed).ok, false);
});

test('accepts intentionally skipped Semgrep SAST only when Detect Semgrep scope succeeded', () => {
  const docsOnly = validSnapshot();
  docsOnly.checkRuns = [
    { id: 1, name: 'Build', status: 'completed', conclusion: 'success' },
    { id: 2, name: 'Quality Gate', status: 'completed', conclusion: 'success' },
    {
      id: 3,
      name: 'Detect Semgrep scope',
      status: 'completed',
      conclusion: 'success',
    },
    { id: 4, name: 'Semgrep SAST', status: 'completed', conclusion: 'skipped' },
  ];
  assert.equal(evaluateMergeReadiness(docsOnly).ok, true);

  const skippedWithoutScope = validSnapshot();
  skippedWithoutScope.checkRuns = [
    { id: 1, name: 'Build', status: 'completed', conclusion: 'success' },
    { id: 2, name: 'Quality Gate', status: 'completed', conclusion: 'success' },
    { id: 4, name: 'Semgrep SAST', status: 'completed', conclusion: 'skipped' },
  ];
  assert.equal(evaluateMergeReadiness(skippedWithoutScope).ok, false);

  const skippedWithFailedScope = validSnapshot();
  skippedWithFailedScope.checkRuns = [
    { id: 1, name: 'Build', status: 'completed', conclusion: 'success' },
    { id: 2, name: 'Quality Gate', status: 'completed', conclusion: 'success' },
    {
      id: 3,
      name: 'Detect Semgrep scope',
      status: 'completed',
      conclusion: 'failure',
    },
    { id: 4, name: 'Semgrep SAST', status: 'completed', conclusion: 'skipped' },
  ];
  assert.equal(evaluateMergeReadiness(skippedWithFailedScope).ok, false);
});

test('refuses unresolved or truncated review threads', () => {
  const unresolved = validSnapshot();
  unresolved.unresolvedThreads = [{ id: 'PRRT_1', path: 'foo.ts' }];
  assert.equal(evaluateMergeReadiness(unresolved).ok, false);
  assert.match(
    evaluateMergeReadiness(unresolved).reasons.join(' '),
    /unresolved review thread/i
  );

  const truncated = validSnapshot();
  truncated.threadsTruncated = true;
  assert.equal(evaluateMergeReadiness(truncated).ok, false);
});

test('refuses missing, older-SHA, or findings-bearing Codex review state', () => {
  const staleSha = validSnapshot();
  staleSha.issueComments = [
    {
      author: 'chatgpt-codex-connector[bot]',
      body: '<!-- codex-review-state:v1 {"code_review":{"commit_sha":"1111111111111111111111111111111111111111","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"}} -->',
    },
  ];
  assert.equal(evaluateMergeReadiness(staleSha).ok, false);

  const hasFindings = validSnapshot();
  hasFindings.issueComments = [
    {
      author: 'chatgpt-codex-connector',
      body: `<!-- codex-review-state:v1 {"code_review":{"commit_sha":"${HEAD_SHA}","has_any_findings":true,"has_unresolved_findings":true,"status":"completed"}} -->`,
    },
  ];
  assert.equal(evaluateMergeReadiness(hasFindings).ok, false);

  const contradictoryLaterReview = validSnapshot();
  contradictoryLaterReview.issueComments[0].updatedAt = '2026-12-16T08:00:00Z';
  contradictoryLaterReview.reviews = [
    {
      author: 'chatgpt-codex-connector[bot]',
      state: 'CHANGES_REQUESTED',
      commit: HEAD_SHA,
      submittedAt: '2026-12-16T08:05:00Z',
      body: 'Here are some automated review suggestions',
    },
  ];
  assert.equal(evaluateMergeReadiness(contradictoryLaterReview).ok, false);

  const contradictoryCommentedFinding = validSnapshot();
  contradictoryCommentedFinding.reviews = [
    {
      author: 'chatgpt-codex-connector',
      state: 'COMMENTED',
      commit: HEAD_SHA,
      submittedAt: '2026-12-16T08:05:00Z',
      body: '<!-- codex-review-receipt:v1 -->\nHere are some automated review suggestions',
    },
  ];
  assert.equal(evaluateMergeReadiness(contradictoryCommentedFinding).ok, false);
});
