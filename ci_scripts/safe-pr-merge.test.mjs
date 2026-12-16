import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMergeReadiness } from './safe-pr-merge.mjs';
import {
  attachCheckRunBaseIdentity,
  GH_MAX_BUFFER_BYTES,
  ghJson,
  normalizeBaseTimelineNodes,
} from './safe-pr-merge-github.mjs';

const HEAD_SHA = 'e448acbcd6e2404472ddb301cf5a2ceccef3a8d6';
const BASE_SHA = '331140fbbfc83dd903435ce71356930a34a3f520';
const NEXT_BASE_SHA = 'a1ab5bd0ee6ab402c99f30e2fd7fad83914d8cb5';
const mkRun = (id, name, conclusion = 'success', status = 'completed') => ({
  id,
  name,
  status,
  conclusion,
  baseRef: 'main',
  baseSha: BASE_SHA,
  runCreatedAt: '2026-12-16T07:50:00Z',
  started_at: '2026-12-16T07:50:05Z',
  completed_at: '2026-12-16T07:55:00Z',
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
      createdAt: '2026-12-16T07:45:00Z',
    },
    compare: {
      status: 'ahead',
      behind_by: 0,
      base_commit: { sha: BASE_SHA },
      merge_base_commit: { sha: BASE_SHA },
    },
    baseRefActivity: [
      {
        activity_type: 'pr_merge',
        after: BASE_SHA,
        timestamp: '2026-12-16T07:30:00Z',
      },
    ],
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
  behind.compare = { ...behind.compare, status: 'behind', behind_by: 2 };
  const verdict = await evaluateMergeReadiness(behind);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reasons.join(' '), /behind main by 2/i);
});

test('refuses ordinary base advances (stacked-PR fast-forwards) and retargets without fresh base-bound CI and Codex review', async () => {
  // Consistent live base SHA update retaining pre-advance review/checks fails.
  const advanced = validSnapshot();
  advanced.pr.baseRefOid = NEXT_BASE_SHA;
  advanced.compare.base_commit.sha = NEXT_BASE_SHA;
  advanced.compare.merge_base_commit.sha = NEXT_BASE_SHA;
  assert.equal((await evaluateMergeReadiness(advanced)).ok, false);

  // Pre-advance checks and un-requested in-flight reviews still fail.
  advanced.baseRefActivity = [
    {
      activity_type: 'pr_merge',
      after: NEXT_BASE_SHA,
      timestamp: '2026-12-16T08:05:00Z',
    },
  ];
  assert.equal((await evaluateMergeReadiness(advanced)).ok, false);

  // Re-run checks + in-flight review without post-advance '@codex review' fail.
  advanced.checkRuns = attachCheckRunBaseIdentity(
    [
      {
        id: 11,
        name: 'Build',
        status: 'completed',
        conclusion: 'success',
        details_url: 'https://github.com/o/r/actions/runs/900/job/11',
        started_at: '2026-12-16T08:06:00Z',
        completed_at: '2026-12-16T08:07:00Z',
      },
      {
        id: 12,
        name: 'Quality Gate',
        status: 'completed',
        conclusion: 'success',
        details_url: 'https://github.com/o/r/actions/runs/900/job/12',
        started_at: '2026-12-16T08:06:00Z',
        completed_at: '2026-12-16T08:07:00Z',
      },
      {
        id: 13,
        name: 'Semgrep SAST',
        status: 'completed',
        conclusion: 'success',
        details_url: 'https://github.com/o/r/actions/runs/901/job/13',
        started_at: '2026-12-16T08:06:00Z',
        completed_at: '2026-12-16T08:07:00Z',
      },
    ],
    [
      {
        id: 900,
        created_at: '2026-12-16T08:06:00Z',
        pull_requests: [
          { number: 4916, base: { ref: 'main', sha: NEXT_BASE_SHA } },
        ],
      },
      {
        id: 901,
        created_at: '2026-12-16T08:06:00Z',
        pull_requests: [
          { number: 4916, base: { ref: 'main', sha: NEXT_BASE_SHA } },
        ],
      },
    ],
    4916
  );
  advanced.issueComments.push({
    id: 101,
    author: 'chatgpt-codex-connector[bot]',
    createdAt: '2026-12-16T08:06:30Z',
    body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
  });
  assert.equal((await evaluateMergeReadiness(advanced)).ok, false);

  // Explicit '@codex review' after 08:05Z followed by a clean Codex receipt passes.
  advanced.issueComments.push(
    {
      id: 102,
      author: 'ogabasseyy',
      createdAt: '2026-12-16T08:07:00Z',
      body: '@codex review',
    },
    {
      id: 103,
      author: 'chatgpt-codex-connector[bot]',
      createdAt: '2026-12-16T08:08:00Z',
      body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${HEAD_SHA.slice(0, 10)}\``,
    }
  );
  const freshAdvanced = await evaluateMergeReadiness(advanced);
  assert.equal(freshAdvanced.ok, true, freshAdvanced.reasons.join('; '));

  // Rebase/push after base advance accepts automatic post-push Codex receipt.
  const rebased = { ...advanced, issueComments: [advanced.issueComments[1]] };
  rebased.headRefActivity = [
    { after: HEAD_SHA, timestamp: '2026-12-16T08:06:00Z' },
  ];
  assert.equal((await evaluateMergeReadiness(rebased)).ok, true);

  // Live GraphQL BaseRefChangedEvent typename also requires post-retarget request + receipt.
  const retargeted = validSnapshot();
  retargeted.baseChangeEvents = normalizeBaseTimelineNodes([
    {
      __typename: 'BaseRefChangedEvent',
      createdAt: '2026-12-16T08:05:00Z',
      previousRefName: 'feat/parent',
      currentRefName: 'main',
    },
  ]);
  assert.equal((await evaluateMergeReadiness(retargeted)).ok, false);
});

test('refuses when any required check is missing, in-progress, or failed, using latest check-run id', async () => {
  const missingBuild = validSnapshot();
  missingBuild.checkRuns = missingBuild.checkRuns.filter(
    (c) => c.name !== 'Build'
  );
  assert.equal((await evaluateMergeReadiness(missingBuild)).ok, false);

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
  assert.equal((await evaluateMergeReadiness(unresolved)).ok, false);

  const truncated = validSnapshot();
  truncated.threadsTruncated = true;
  assert.equal((await evaluateMergeReadiness(truncated)).ok, false);
});

test('reconciles Codex evidence chronologically, including PR-historical summary updates after clean receipts', async () => {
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
  assert.equal(parsed.patch.length, 1_200_000);
});
