export const HEAD_SHA = 'e448acbcd6e2404472ddb301cf5a2ceccef3a8d6';
export const BASE_SHA = '331140fbbfc83dd903435ce71356930a34a3f520';
export const NEXT_BASE_SHA = 'a1ab5bd0ee6ab402c99f30e2fd7fad83914d8cb5';

const WORKFLOW_BY_CHECK = {
  Build: '.github/workflows/ci.yml',
  'Quality Gate': '.github/workflows/ci.yml',
  'Semgrep SAST': '.github/workflows/security.yml',
  'Detect Semgrep scope': '.github/workflows/security.yml',
};

export const mkRun = (
  id,
  name,
  conclusion = 'success',
  status = 'completed'
) => ({
  id,
  name,
  status,
  conclusion,
  app: { id: 15368, slug: 'github-actions' },
  workflowPath: WORKFLOW_BY_CHECK[name] ?? '.github/workflows/ci.yml',
  workflowEvent: 'pull_request',
  baseRef: 'main',
  baseSha: BASE_SHA,
  runCreatedAt: '2026-12-16T07:50:00Z',
  started_at: '2026-12-16T07:50:05Z',
  completed_at: '2026-12-16T07:55:00Z',
});

export const mkMuseReview = ({
  id = 500,
  head = HEAD_SHA,
  base = BASE_SHA,
  runId = 700,
  at = '2026-12-16T08:00:30Z',
  verdict = 'Looks good to merge.',
  findings = '- No meaningful issues found.',
} = {}) => ({
  id,
  user: { login: 'github-actions[bot]', type: 'Bot' },
  commit_id: head,
  submitted_at: at,
  body: `<!-- muse-code-review sha:${head} base:${base.slice(0, 10)} -->\n## Muse code review (advisory)\n\nWorkflow: https://github.com/ogabasseyy/Baci/actions/runs/${runId}\n\n## Verdict\n\n${verdict}\n\n## Findings\n\n${findings}\n\n## Suggested next steps\n`,
});

export function validSnapshot() {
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
    workflowRuns: [
      {
        id: 700,
        name: 'Muse Code Review',
        path: '.github/workflows/muse-code-review.yml',
        head_sha: HEAD_SHA,
        status: 'completed',
        conclusion: 'success',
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
    reviews: [mkMuseReview()],
    reviewComments: [],
  };
}
