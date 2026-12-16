import { execFileSync } from 'node:child_process';

export function ghJson(args) {
  const out = execFileSync('gh', args, { encoding: 'utf8' });
  return JSON.parse(out);
}

const THREADS_QUERY = `query($owner: String!, $name: String!, $pr: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved path }
      }
    }
  }
}`;

export function fetchLiveSnapshot(repo, prNumber) {
  const [owner, name] = repo.split('/');
  const pr = ghJson([
    'pr',
    'view',
    String(prNumber),
    '--repo',
    repo,
    '--json',
    'number,state,isDraft,headRefOid,baseRefName',
  ]);
  const compare = ghJson([
    'api',
    `repos/${repo}/compare/${encodeURIComponent(pr.baseRefName)}...${pr.headRefOid}`,
  ]);
  const checkPages = ghJson([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/commits/${pr.headRefOid}/check-runs`,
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

  const unresolvedThreads = [];
  let cursor = null;
  let threadsTruncated = false;
  for (let page = 0; page < 10; page += 1) {
    const gqlArgs = [
      'api',
      'graphql',
      '-f',
      `query=${THREADS_QUERY}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-F',
      `pr=${prNumber}`,
    ];
    if (cursor) gqlArgs.push('-f', `after=${cursor}`);
    const res = ghJson(gqlArgs);
    const conn = res?.data?.repository?.pullRequest?.reviewThreads;
    if (!conn) {
      threadsTruncated = true;
      break;
    }
    for (const node of conn.nodes ?? []) {
      if (node && !node.isResolved) unresolvedThreads.push(node);
    }
    if (!conn.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
    if (page === 9) threadsTruncated = true;
  }

  return {
    pr,
    compare,
    checkRuns,
    issueComments,
    reviews,
    reviewComments,
    unresolvedThreads,
    threadsTruncated,
  };
}
