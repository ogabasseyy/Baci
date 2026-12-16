import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMergeReadiness } from './safe-pr-merge.mjs';
import {
  BASE_SHA,
  HEAD_SHA,
  mkMuseReview,
  validSnapshot,
} from './safe-pr-merge.test-helpers.mjs';

test('requires a verified clean Muse review matching workflow provenance, head/base markers, and clean sections', async () => {
  const noMuse = validSnapshot();
  noMuse.reviews = [];
  const missingVerdict = await evaluateMergeReadiness(noMuse);
  assert.equal(missingVerdict.ok, false);
  assert.match(missingVerdict.reasons.join(' '), /Missing clean Muse/i);

  // Muse review saying "Do not merge" with high finding and no inline thread is rejected.
  const doNotMerge = validSnapshot();
  doNotMerge.reviews = [
    mkMuseReview({
      verdict: 'Do not merge until the auth bypass is fixed.',
      findings: '- high: Missing permission check in apps/web/src/route.ts:42',
    }),
  ];
  const badVerdict = await evaluateMergeReadiness(doNotMerge);
  assert.equal(badVerdict.ok, false);
  assert.match(
    badVerdict.reasons.join(' '),
    /Muse review .* reported findings/i
  );

  // Even --owner-waive-muse cannot override active Muse findings / "Do not merge".
  const waivedFindings = await evaluateMergeReadiness(doNotMerge, {
    ownerWaiveMuse: 'Owner emergency override attempt',
  });
  assert.equal(waivedFindings.ok, false);

  // Fallback notice is rejected by default, and waivable only with explicit owner reason (when no prior findings).
  const fallbackOnly = validSnapshot();
  fallbackOnly.reviews = [
    {
      id: 501,
      user: { login: 'github-actions[bot]', type: 'Bot' },
      commit_id: HEAD_SHA,
      submitted_at: '2026-12-16T08:01:00Z',
      body: `<!-- muse-code-review sha:${HEAD_SHA} base:${BASE_SHA.slice(0, 10)} -->\n<!-- muse-fallback:v1 -->\n## Muse code review (advisory)\n\nWorkflow: https://github.com/ogabasseyy/Baci/actions/runs/700\n\n## Verdict\n\nMuse did not return a review (step outcome: \`failure\`).\n\n## Findings\n\n- low: No review content was produced.\n\n## Suggested next steps\n\nRe-run the workflow.`,
    },
  ];
  assert.equal((await evaluateMergeReadiness(fallbackOnly)).ok, false);
  const waivedOutage = await evaluateMergeReadiness(fallbackOnly, {
    ownerWaiveMuse: 'Owner waived Muse due to Meta API 402 billing outage',
  });
  assert.equal(waivedOutage.ok, true, waivedOutage.reasons.join('; '));

  // Spoofed workflow provenance (pointing at a non-Muse workflow run) is rejected and not waivable.
  const spoofedRun = validSnapshot();
  spoofedRun.workflowRuns = [
    {
      id: 700,
      name: 'CI Quality Gate',
      path: '.github/workflows/ci.yml',
      head_sha: HEAD_SHA,
      status: 'completed',
      conclusion: 'success',
    },
  ];
  assert.equal(
    (
      await evaluateMergeReadiness(spoofedRun, {
        ownerWaiveMuse: 'Should not waive spoofed provenance',
      })
    ).ok,
    false
  );

  // Manual '@muse review' receipt from muse-comment-review.yml (default branch) passes.
  const commentMuse = validSnapshot();
  commentMuse.workflowRuns = [
    {
      id: 702,
      name: 'Muse Comment Review',
      path: '.github/workflows/muse-comment-review.yml',
      event: 'issue_comment',
      head_branch: 'main',
      head_sha: BASE_SHA,
      created_at: '2026-12-16T08:01:00Z',
      status: 'completed',
      conclusion: 'success',
    },
  ];
  commentMuse.reviews = [
    mkMuseReview({ id: 505, runId: 702, at: '2026-12-16T08:02:00Z' }),
  ];
  const commentVerdict = await evaluateMergeReadiness(commentMuse);
  assert.equal(commentVerdict.ok, true, commentVerdict.reasons.join('; '));

  // Structured inability-to-review verdict with empty findings is rejected.
  const incompleteMuse = validSnapshot();
  incompleteMuse.reviews = [
    {
      ...mkMuseReview({
        id: 506,
        verdict:
          'Unable to complete review because required files could not be read.',
      }),
      body: `<!-- muse-code-review sha:${HEAD_SHA} base:${BASE_SHA.slice(0, 10)} -->\n## Muse code review (advisory)\n\nWorkflow: https://github.com/ogabasseyy/Baci/actions/runs/700\n\n## Verdict\n\nUnable to complete review because required files could not be read.\n\n## Findings\n\n- No meaningful issues found.\n\n## Suggested next steps\n\n- Rerun after restoring access.\n`,
    },
  ];
  assert.equal((await evaluateMergeReadiness(incompleteMuse)).ok, false);

  // Superseded old-base inline Muse comments and non-triggering '@muse review' comments do not block.
  const supersededAndNonTrigger = validSnapshot();
  supersededAndNonTrigger.reviewComments = [
    {
      id: 901,
      pull_request_review_id: 400,
      user: { login: 'github-actions[bot]', type: 'Bot' },
      commit_id: HEAD_SHA,
      created_at: '2026-12-16T07:55:00Z',
      body: '**[medium] Old base note**\n\n<sub>Useful? React with 👍 / 👎.</sub>',
    },
  ];
  supersededAndNonTrigger.issueComments.push(
    {
      id: 301,
      author: 'stranger',
      author_association: 'NONE',
      createdAt: '2026-12-16T08:05:00Z',
      body: '@muse review',
    },
    {
      id: 302,
      author: 'ogabasseyy',
      author_association: 'OWNER',
      createdAt: '2026-12-16T08:05:01Z',
      body: ' @muse review',
    }
  );
  const okAfterSuperseded = await evaluateMergeReadiness(
    supersededAndNonTrigger
  );
  assert.equal(
    okAfterSuperseded.ok,
    true,
    okAfterSuperseded.reasons.join('; ')
  );

  // Authorized byte-0 '@muse review' after latest receipt marks Muse in-flight.
  supersededAndNonTrigger.issueComments.push({
    id: 303,
    author: 'ogabasseyy',
    author_association: 'OWNER',
    createdAt: '2026-12-16T08:06:00Z',
    body: '@muse review  \r\n',
  });
  assert.equal(
    (await evaluateMergeReadiness(supersededAndNonTrigger)).ok,
    false
  );
});
