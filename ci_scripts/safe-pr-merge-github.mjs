import { execFileSync } from 'node:child_process';

export const GH_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const COMPARE_JQ =
  '{status, behind_by, base_commit: {sha: .base_commit.sha}, merge_base_commit: {sha: .merge_base_commit.sha}}';
const CHECK_RUNS_JQ =
  '{check_runs: [.check_runs[] | {id, name, status, conclusion, started_at, completed_at}]}';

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

export function fetchPrIdentity(repo, prNumber) {
  return ghJson([
    'pr',
    'view',
    String(prNumber),
    '--repo',
    repo,
    '--json',
    'number,state,isDraft,headRefOid,baseRefName,baseRefOid',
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
  const checkPages = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/commits/${pr.headRefOid}/check-runs`,
    '--jq',
    CHECK_RUNS_JQ,
  ]);
  const checkRuns = checkPages.flatMap((page) => page?.check_runs ?? []);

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
  const defaultBranch =
    threadPages.rootData?.repository?.defaultBranchRef?.name ?? null;
  const unresolvedThreads = threadPages.nodes.filter((n) => !n.isResolved);

  const timelinePages = paginateGraphql(
    owner,
    name,
    prNumber,
    BASE_TIMELINE_QUERY,
    (res) => res?.data?.repository?.pullRequest?.timelineItems
  );
  const baseChangeEvents = normalizeBaseTimelineNodes(timelinePages.nodes);

  return {
    pr,
    defaultBranch,
    compare,
    checkRuns,
    issueComments,
    reviews,
    reviewComments,
    unresolvedThreads,
    threadsTruncated: threadPages.truncated,
    baseChangeEvents,
    baseTimelineTruncated: timelinePages.truncated,
  };
}
