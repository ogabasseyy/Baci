import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMergeReadiness } from './safe-pr-merge.mjs';
import {
  GH_MAX_BUFFER_BYTES,
  ghJson,
  normalizeBaseTimelineNodes,
} from './safe-pr-merge-github.mjs';

const HEAD_SHA = 'e448acbcd6e2404472ddb301cf5a2ceccef3a8d6';
const BASE_SHA = '331140fbbfc83dd903435ce71356930a34a3f520';
const mkRun = (id, name, conclusion = 'success', status = 'completed') => ({
  id,
  name,
  status,
  conclusion,
});

function validSnapshot() {
  return {
    defaultBranch: 'main',
    pr: {
      number: 4916,
      state: 'OPEN',
      isDraft: false,
      headRefOid: HEAD_SHA,
      baseRefName: 'main',
      baseRefOid: BASE_SHA,
    },
    compare: {
      status: 'ahead',
      behind_by: 0,
      base_commit: { sha: BASE_SHA },
      merge_base_commit: { sha: BASE_SHA },
    },
    checkRuns: [
      mkRun(1, 'Build'),
      mkRun(2, 'Quality Gate'),
      mkRun(3, 'Semgrep SAST'),
    ],
    unresolvedThreads: [],
    threadsTruncated: false,
    baseChangeEvents: [],
    baseTimelineTruncated: false,
    issueComments: [
      {
        id: 100,
        author: 'chatgpt-codex-connector[bot]',
        createdAt: '2026-12-16T08:00:00Z',
        updatedAt: '2026-12-16T08:00:00Z',
        body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {"code_review":{"commit_sha":"${HEAD_SHA}","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"}} -->`,
      },
    ],
    reviews: [],
    reviewComments: [],
  };
}

test('approves a non-draft, up-to-date PR with all required checks green, threads resolved, and Codex clean', async () => {
  const verdict = await evaluateMergeReadiness(validSnapshot());
  assert.equal(verdict.ok, true, verdict.reasons.join('; '));
  assert.deepEqual(verdict.reasons, []);
});

test('refuses draft or non-open pull requests', async () => {
  const draft = validSnapshot();
  draft.pr.isDraft = true;
  const draftVerdict = await evaluateMergeReadiness(draft);
  assert.equal(draftVerdict.ok, false);
  assert.match(draftVerdict.reasons.join(' '), /draft/i);

  const closed = validSnapshot();
  closed.pr.state = 'CLOSED';
  assert.equal((await evaluateMergeReadiness(closed)).ok, false);
});

test('refuses branches behind base branch (strict status-check equivalent)', async () => {
  const behind = validSnapshot();
  behind.compare = {
    ...behind.compare,
    status: 'behind',
    behind_by: 2,
  };
  const verdict = await evaluateMergeReadiness(behind);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reasons.join(' '), /behind main by 2/i);
});

test('refuses base branch mismatch, baseRefOid mismatch, or pre-retarget Codex/CI evidence', async () => {
  const changedBase = validSnapshot();
  changedBase.pr.baseRefName = 'release/next';
  assert.equal((await evaluateMergeReadiness(changedBase)).ok, false);

  const changedBaseSha = validSnapshot();
  changedBaseSha.pr.baseRefOid = '2222222222222222222222222222222222222222';
  assert.equal((await evaluateMergeReadiness(changedBaseSha)).ok, false);

  const pinnedBaseMismatch = validSnapshot();
  assert.equal(
    (
      await evaluateMergeReadiness(pinnedBaseMismatch, {
        expectedBaseOid: '2222222222222222222222222222222222222222',
      })
    ).ok,
    false
  );

  const staleAfterRetarget = validSnapshot();
  staleAfterRetarget.baseChangeEvents = normalizeBaseTimelineNodes([
    {
      __typename: 'BaseRefChangedEvent',
      createdAt: '2026-12-16T08:05:00Z',
      previousRefName: 'feat/parent',
      currentRefName: 'main',
    },
  ]);
  staleAfterRetarget.checkRuns = staleAfterRetarget.checkRuns.map((c) => ({
    ...c,
    started_at: '2026-12-16T08:06:00Z',
    completed_at: '2026-12-16T08:07:00Z',
  }));
  const staleVerdict = await evaluateMergeReadiness(staleAfterRetarget);
  assert.equal(staleVerdict.ok, false);
  assert.match(staleVerdict.reasons.join(' '), /retargeted|predates/i);

  // Even a post-retarget Codex receipt from an in-flight review of the old base
  // must be rejected when no fresh '@codex review' request was posted after the retarget.
  const receiptWithoutPostRetargetRequest = structuredClone(staleAfterRetarget);
  receiptWithoutPostRetargetRequest.issueComments.push({
    id: 101,
    author: 'chatgpt-codex-connector[bot]',
    createdAt: '2026-12-16T08:08:00Z',
    body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
  });
  assert.equal(
    (await evaluateMergeReadiness(receiptWithoutPostRetargetRequest)).ok,
    false
  );

  const freshAfterRetarget = structuredClone(staleAfterRetarget);
  freshAfterRetarget.issueComments.push(
    {
      id: 101,
      author: 'ogabasseyy',
      createdAt: '2026-12-16T08:06:00Z',
      body: '@codex review',
    },
    {
      id: 102,
      author: 'chatgpt-codex-connector[bot]',
      createdAt: '2026-12-16T08:08:00Z',
      body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
    }
  );
  const freshVerdict = await evaluateMergeReadiness(freshAfterRetarget);
  assert.equal(freshVerdict.ok, true, freshVerdict.reasons.join('; '));
});

test('refuses when any required check is missing, in-progress, or failed, using latest check-run id', async () => {
  const missingBuild = validSnapshot();
  missingBuild.checkRuns = missingBuild.checkRuns.filter(
    (c) => c.name !== 'Build'
  );
  const missingVerdict = await evaluateMergeReadiness(missingBuild);
  assert.equal(missingVerdict.ok, false);
  assert.match(missingVerdict.reasons.join(' '), /Build/);

  const rerunPassed = validSnapshot();
  rerunPassed.checkRuns = [
    mkRun(10, 'Build', 'failure'),
    mkRun(11, 'Build'),
    mkRun(12, 'Quality Gate'),
    mkRun(13, 'Semgrep SAST'),
  ];
  assert.equal((await evaluateMergeReadiness(rerunPassed)).ok, true);

  const rerunFailed = validSnapshot();
  rerunFailed.checkRuns = [
    mkRun(10, 'Build'),
    mkRun(14, 'Build', 'failure'),
    mkRun(12, 'Quality Gate'),
    mkRun(13, 'Semgrep SAST'),
  ];
  assert.equal((await evaluateMergeReadiness(rerunFailed)).ok, false);
});

test('accepts intentionally skipped Semgrep SAST only when Detect Semgrep scope succeeded', async () => {
  const docsOnly = validSnapshot();
  docsOnly.checkRuns = [
    mkRun(1, 'Build'),
    mkRun(2, 'Quality Gate'),
    mkRun(3, 'Detect Semgrep scope'),
    mkRun(4, 'Semgrep SAST', 'skipped'),
  ];
  assert.equal((await evaluateMergeReadiness(docsOnly)).ok, true);

  const skippedWithoutScope = validSnapshot();
  skippedWithoutScope.checkRuns = [
    mkRun(1, 'Build'),
    mkRun(2, 'Quality Gate'),
    mkRun(4, 'Semgrep SAST', 'skipped'),
  ];
  assert.equal((await evaluateMergeReadiness(skippedWithoutScope)).ok, false);
});

test('refuses unresolved or truncated review threads', async () => {
  const unresolved = validSnapshot();
  unresolved.unresolvedThreads = [{ id: 'PRRT_1', path: 'foo.ts' }];
  const unresolvedVerdict = await evaluateMergeReadiness(unresolved);
  assert.equal(unresolvedVerdict.ok, false);
  assert.match(
    unresolvedVerdict.reasons.join(' '),
    /unresolved review thread/i
  );

  const truncated = validSnapshot();
  truncated.threadsTruncated = true;
  assert.equal((await evaluateMergeReadiness(truncated)).ok, false);
});

test('reconciles Codex evidence chronologically, including receipt-only clean re-reviews', async () => {
  const staleSha = validSnapshot();
  staleSha.issueComments = [
    {
      id: 101,
      author: 'chatgpt-codex-connector[bot]',
      createdAt: '2026-12-16T08:00:00Z',
      body: '<!-- codex-review-state:v1 {"code_review":{"commit_sha":"1111111111111111111111111111111111111111","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"}} -->',
    },
  ];
  assert.equal((await evaluateMergeReadiness(staleSha)).ok, false);

  const contradictoryLaterReview = validSnapshot();
  contradictoryLaterReview.reviews = [
    {
      id: 201,
      author: 'chatgpt-codex-connector[bot]',
      state: 'CHANGES_REQUESTED',
      commit: HEAD_SHA,
      submittedAt: '2026-12-16T08:05:00Z',
      body: '<!-- codex-review-receipt:v1 -->\nHere are some automated review suggestions',
    },
  ];
  assert.equal(
    (await evaluateMergeReadiness(contradictoryLaterReview)).ok,
    false
  );

  const receiptOnlyRereview = validSnapshot();
  receiptOnlyRereview.issueComments = [
    {
      id: 102,
      author: 'chatgpt-codex-connector[bot]',
      createdAt: '2026-12-16T08:00:00Z',
      updatedAt: '2026-12-16T08:10:04Z',
      body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {"code_review":{"commit_sha":"${HEAD_SHA}","has_any_findings":true,"has_unresolved_findings":false,"status":"completed"}} -->`,
    },
    {
      id: 103,
      author: 'chatgpt-codex-connector[bot]',
      createdAt: '2026-12-16T08:10:00Z',
      updatedAt: '2026-12-16T08:10:00Z',
      body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
    },
  ];
  receiptOnlyRereview.reviews = [
    {
      id: 202,
      author: 'chatgpt-codex-connector[bot]',
      state: 'COMMENTED',
      commit: HEAD_SHA,
      submittedAt: '2026-12-16T08:02:00Z',
      body: '<!-- codex-review-receipt:v1 -->\nHere are some automated review suggestions',
    },
  ];
  const rereviewVerdict = await evaluateMergeReadiness(receiptOnlyRereview);
  assert.equal(rereviewVerdict.ok, true, rereviewVerdict.reasons.join('; '));
});

test('ghJson configures a 64 MiB buffer and parses >1 MiB responses without ENOBUFS', () => {
  let seenOpts = null;
  const largePayload = JSON.stringify({ patch: 'x'.repeat(1_200_000) });
  const parsed = ghJson(['api', 'test'], (_cmd, _args, opts) => {
    seenOpts = opts;
    return largePayload;
  });
  assert.equal(seenOpts?.maxBuffer, GH_MAX_BUFFER_BYTES);
  assert.ok(GH_MAX_BUFFER_BYTES >= 64 * 1024 * 1024);
  assert.equal(parsed.patch.length, 1_200_000);
});
