import { execFileSync } from 'node:child_process';

export const GH_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const COMPARE_JQ =
  '{status, behind_by, base_commit: {sha: .base_commit.sha}, merge_base_commit: {sha: .merge_base_commit.sha}}';
const RUN_ID_FROM_URL_RE = /\/actions\/runs\/(\d+)\b/;
const MUSE_RUN_URL_RE =
  /^Workflow:\s*https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/(\d+)\b/m;
const SHA_RE = /^[0-9a-f]{40}$/i;

export const CANONICAL_WORKFLOW_BY_CHECK = Object.freeze({
  Build: '.github/workflows/ci.yml',
  'Quality Gate': '.github/workflows/ci.yml',
  'Semgrep SAST': '.github/workflows/security.yml',
  'Detect Semgrep scope': '.github/workflows/security.yml',
});

export function isCanonicalCheckProvenance(run) {
  const expectedWorkflow = CANONICAL_WORKFLOW_BY_CHECK[run?.name];
  if (!expectedWorkflow) return true;
  const appOk =
    Number(run?.app?.id) === 15368 || run?.app?.slug === 'github-actions';
  const wfOk = run?.workflowPath === expectedWorkflow;
  const eventOk = !run?.workflowEvent || run.workflowEvent === 'pull_request';
  return appOk && wfOk && eventOk;
}

export function verifyCheckRunBaseAndFreshness(
  run,
  baseName,
  baseSha,
  floorMs
) {
  const runBaseSha = String(run?.baseSha ?? '');
  if (
    !SHA_RE.test(runBaseSha) ||
    runBaseSha.toLowerCase() !== baseSha.toLowerCase()
  ) {
    return `ran against base '${runBaseSha.slice(0, 10) || 'unknown'}', expected '${baseSha.slice(0, 10)}'`;
  }
  if (run?.baseRef && run.baseRef !== baseName) {
    return `ran against base branch '${run.baseRef}', expected '${baseName}'`;
  }
  if (floorMs !== null) {
    const ts =
      run?.started_at ??
      run?.startedAt ??
      run?.completed_at ??
      run?.completedAt;
    const ms = Date.parse(ts ?? '');
    if (!Number.isFinite(ms) || ms <= floorMs)
      return 'predates current base tip';
  }
  return null;
}

export function ghJson(args, execImpl = execFileSync) {
  const out = execImpl('gh', args, {
    encoding: 'utf8',
    maxBuffer: GH_MAX_BUFFER_BYTES,
  });
  return JSON.parse(out);
}

const THREADS_QUERY = `query($owner: String!, $name: String!, $pr: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved path }
      }
    }
  }
}`;

const BASE_TIMELINE_QUERY = `query($owner: String!, $name: String!, $pr: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      timelineItems(
        first: 100
        after: $after
        itemTypes: [BASE_REF_CHANGED_EVENT, BASE_REF_FORCE_PUSHED_EVENT]
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on BaseRefChangedEvent {
            createdAt
            previousRefName
            currentRefName
          }
          ... on BaseRefForcePushedEvent {
            createdAt
            beforeCommit { oid }
            afterCommit { oid }
          }
        }
      }
    }
  }
}`;

function paginateGraphql(owner, name, prNumber, query, pickConnection) {
  const nodes = [];
  let cursor = null;
  let truncated = false;
  let rootData = null;
  for (let page = 0; page < 10; page += 1) {
    const gqlArgs = [
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-F',
      `pr=${prNumber}`,
    ];
    if (cursor) gqlArgs.push('-f', `after=${cursor}`);
    const res = ghJson(gqlArgs);
    rootData ??= res?.data ?? null;
    const conn = pickConnection(res);
    if (!conn) {
      truncated = true;
      break;
    }
    for (const node of conn.nodes ?? []) {
      if (node) nodes.push(node);
    }
    if (!conn.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
    if (page === 9) truncated = true;
  }
  return { nodes, truncated, rootData };
}

const GRAPHQL_TIMELINE_TYPES = Object.freeze({
  BaseRefChangedEvent: 'BASE_REF_CHANGED_EVENT',
  BaseRefForcePushedEvent: 'BASE_REF_FORCE_PUSHED_EVENT',
  BASE_REF_CHANGED_EVENT: 'BASE_REF_CHANGED_EVENT',
  BASE_REF_FORCE_PUSHED_EVENT: 'BASE_REF_FORCE_PUSHED_EVENT',
});

export function normalizeBaseTimelineNodes(nodes) {
  return (nodes ?? []).map((node) => ({
    type: GRAPHQL_TIMELINE_TYPES[node?.__typename ?? node?.type] ?? 'UNKNOWN',
    createdAt: node?.createdAt ?? null,
    previousRefName: node?.previousRefName ?? null,
    currentRefName: node?.currentRefName ?? null,
    beforeOid: node?.beforeCommit?.oid ?? node?.beforeOid ?? null,
    afterOid: node?.afterCommit?.oid ?? node?.afterOid ?? null,
  }));
}

export function attachCheckRunBaseIdentity(checkRuns, workflowRuns, prNumber) {
  const byRunId = new Map();
  for (const wf of workflowRuns ?? []) {
    const prEntry = (wf?.pull_requests ?? []).find(
      (p) => Number(p?.number) === Number(prNumber)
    );
    if (wf?.id && prEntry) {
      byRunId.set(String(wf.id), {
        baseRef: prEntry.base?.ref ?? null,
        baseSha: prEntry.base?.sha ?? null,
        runCreatedAt: wf.created_at ?? null,
        workflowPath: wf.path ?? null,
        workflowEvent: wf.event ?? null,
      });
    }
  }
  return (checkRuns ?? []).map((run) => {
    const runId = RUN_ID_FROM_URL_RE.exec(run?.details_url ?? '')?.[1];
    const meta = runId ? byRunId.get(runId) : null;
    return meta ? { ...meta, ...run } : run;
  });
}

export function fetchPrIdentity(repo, prNumber) {
  return ghJson([
    'pr',
    'view',
    String(prNumber),
    '--repo',
    repo,
    '--json',
    'number,state,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,baseRefOid,createdAt',
  ]);
}

export function fetchLiveSnapshot(repo, prNumber) {
  const [owner, name] = repo.split('/');
  const pr = fetchPrIdentity(repo, prNumber);
  const compare = ghJson([
    'api',
    `repos/${repo}/compare/${encodeURIComponent(pr.baseRefName)}...${pr.headRefOid}`,
    '--jq',
    COMPARE_JQ,
  ]);
  const baseRefActivity = ghJson([
    'api',
    `repos/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${pr.baseRefName}`)}&per_page=30`,
  ]);
  const headRefActivity =
    !pr.isCrossRepository && pr.headRefName
      ? ghJson([
          'api',
          `repos/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${pr.headRefName}`)}&per_page=10`,
        ])
      : [];
  const workflowRuns = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/actions/runs?head_sha=${pr.headRefOid}&per_page=100`,
  ]).flatMap((page) => page?.workflow_runs ?? []);
  const rawCheckRuns = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/commits/${pr.headRefOid}/check-runs`,
  ]).flatMap((page) => page?.check_runs ?? []);
  const checkRuns = attachCheckRunBaseIdentity(
    rawCheckRuns,
    workflowRuns,
    prNumber
  );

  const issueComments = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/issues/${prNumber}/comments`,
  ]).flat();
  const reviews = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/pulls/${prNumber}/reviews`,
  ]).flat();
  const knownRunIds = new Set(workflowRuns.map((wf) => String(wf?.id ?? '')));
  for (const r of reviews) {
    const body = String(r?.body ?? '');
    if (!body.includes('<!-- muse-code-review')) continue;
    const runId = MUSE_RUN_URL_RE.exec(body)?.[1];
    if (runId && !knownRunIds.has(runId)) {
      knownRunIds.add(runId);
      try {
        workflowRuns.push(
          ghJson(['api', `repos/${repo}/actions/runs/${runId}`])
        );
      } catch {
        // Leave missing so evaluateMuseGate fails closed on unresolvable run IDs.
      }
    }
  }
  const reviewComments = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/pulls/${prNumber}/comments`,
  ]).flat();

  const threadPages = paginateGraphql(
    owner,
    name,
    prNumber,
    THREADS_QUERY,
    (res) => res?.data?.repository?.pullRequest?.reviewThreads
  );
  const timelinePages = paginateGraphql(
    owner,
    name,
    prNumber,
    BASE_TIMELINE_QUERY,
    (res) => res?.data?.repository?.pullRequest?.timelineItems
  );

  return {
    pr,
    defaultBranch:
      threadPages.rootData?.repository?.defaultBranchRef?.name ?? null,
    compare,
    baseRefActivity,
    headRefActivity,
    workflowRuns,
    checkRuns,
    issueComments,
    reviews,
    reviewComments,
    unresolvedThreads: threadPages.nodes.filter((n) => !n.isResolved),
    threadsTruncated: threadPages.truncated,
    baseChangeEvents: normalizeBaseTimelineNodes(timelinePages.nodes),
    baseTimelineTruncated: timelinePages.truncated,
  };
}
