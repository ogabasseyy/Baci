#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fetchLiveSnapshot, ghJson } from './safe-pr-merge-github.mjs';

export const REQUIRED_CHECKS = Object.freeze([
  'Build',
  'Quality Gate',
  'Semgrep SAST',
]);

const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CODEX_AUTHORS = new Set([
  'chatgpt-codex-connector',
  'chatgpt-codex-connector[bot]',
]);

function extractCodexState(comments, reviews, headRefOid) {
  let latestState = null;
  let hasReceipt = false;

  for (const comment of comments ?? []) {
    if (!CODEX_AUTHORS.has(comment?.author)) continue;
    const body = String(comment?.body ?? '');
    const stateMatch =
      /<!--\s*codex-review-state:v1\s+(\{[^\n]*?\})\s*-->/.exec(body);
    if (stateMatch) {
      try {
        latestState = JSON.parse(stateMatch[1]);
      } catch {
        return { clean: false, reason: 'Malformed codex-review-state JSON' };
      }
    }
    if (
      body.includes('<!-- codex-review-receipt:v1 -->') &&
      body.includes("Didn't find any major issues") &&
      body.includes(headRefOid.slice(0, 10))
    ) {
      hasReceipt = true;
    }
  }

  if (latestState?.code_review) {
    const cr = latestState.code_review;
    if (cr.commit_sha !== headRefOid) {
      return {
        clean: false,
        reason: `Codex summary targets ${cr.commit_sha ?? 'none'}, expected ${headRefOid}`,
      };
    }
    if (
      cr.status !== 'completed' ||
      cr.has_any_findings !== false ||
      cr.has_unresolved_findings !== false
    ) {
      return {
        clean: false,
        reason: `Codex review on ${headRefOid.slice(0, 10)} is not clean (status=${cr.status}, findings=${cr.has_any_findings})`,
      };
    }
    return { clean: true, reason: '' };
  }

  const hasFindingReview = (reviews ?? []).some(
    (r) =>
      CODEX_AUTHORS.has(r?.author) &&
      r?.commit === headRefOid &&
      (r?.state === 'CHANGES_REQUESTED' ||
        String(r?.body ?? '').includes(
          'Here are some automated review suggestions'
        ) ||
        String(r?.body ?? '').includes('codex-code-review-finding:v1'))
  );
  if (hasReceipt && !hasFindingReview) {
    return { clean: true, reason: '' };
  }
  return {
    clean: false,
    reason: `Missing clean Codex review verdict for ${headRefOid.slice(0, 10)}`,
  };
}

export function evaluateMergeReadiness(snapshot) {
  const reasons = [];
  const pr = snapshot?.pr;
  if (!pr || typeof pr !== 'object') {
    return { ok: false, reasons: ['Missing pull request metadata'] };
  }
  if (pr.state !== 'OPEN') {
    reasons.push(`Pull request state is '${pr.state}', expected 'OPEN'`);
  }
  if (pr.isDraft !== false) {
    reasons.push('Pull request is still a draft');
  }
  const headSha = String(pr.headRefOid ?? '');
  if (!SHA_RE.test(headSha)) {
    reasons.push(`Invalid headRefOid '${headSha}'`);
  }

  const baseName = String(pr.baseRefName ?? 'main');
  const behindBy = snapshot?.compare?.behind_by;
  const compareStatus = snapshot?.compare?.status;
  if (
    !Number.isInteger(behindBy) ||
    behindBy !== 0 ||
    (compareStatus !== 'ahead' && compareStatus !== 'identical')
  ) {
    reasons.push(
      `Branch is behind ${baseName} by ${behindBy ?? 'unknown'} commit(s) (status=${compareStatus ?? 'unknown'}); rebase/sync first`
    );
  }

  const latestByName = new Map();
  for (const run of snapshot?.checkRuns ?? []) {
    if (!run?.name) continue;
    const prev = latestByName.get(run.name);
    if (!prev || Number(run.id ?? 0) >= Number(prev.id ?? 0)) {
      latestByName.set(run.name, run);
    }
  }
  for (const required of REQUIRED_CHECKS) {
    const run = latestByName.get(required);
    if (!run) {
      reasons.push(
        `Required check '${required}' is missing on ${headSha.slice(0, 10)}`
      );
    } else if (
      String(run.status).toLowerCase() !== 'completed' ||
      String(run.conclusion).toLowerCase() !== 'success'
    ) {
      reasons.push(
        `Required check '${required}' is not green (status=${run.status}, conclusion=${run.conclusion})`
      );
    }
  }

  if (snapshot?.threadsTruncated) {
    reasons.push(
      'Review threads could not be completely paginated (fail-closed)'
    );
  }
  const unresolvedCount = (snapshot?.unresolvedThreads ?? []).length;
  if (unresolvedCount > 0) {
    reasons.push(`${unresolvedCount} unresolved review thread(s) remain`);
  }

  if (SHA_RE.test(headSha)) {
    const codex = extractCodexState(
      snapshot?.issueComments,
      snapshot?.reviews,
      headSha
    );
    if (!codex.clean) {
      reasons.push(codex.reason);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function parseCli(argv) {
  let prNumber = null;
  let method = '--squash';
  let dryRun = false;
  let deleteBranch = false;
  let repo = '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (/^\d+$/.test(arg) && prNumber === null) {
      prNumber = Number(arg);
    } else if (arg === '--squash' || arg === '--rebase') {
      method = arg;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--delete-branch') {
      deleteBranch = true;
    } else if (arg === '--repo' && argv[i + 1]) {
      repo = argv[i + 1];
      i += 1;
    } else {
      throw new Error(
        `Unsupported flag '${arg}'. Usage: node ci_scripts/safe-pr-merge.mjs <pr> [--squash|--rebase] [--delete-branch] [--dry-run] [--repo owner/repo]`
      );
    }
  }
  if (!prNumber) {
    throw new Error(
      'Missing PR number. Usage: node ci_scripts/safe-pr-merge.mjs <pr> [--squash|--rebase] [--delete-branch] [--dry-run]'
    );
  }
  if (!repo) {
    repo = ghJson(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;
  }
  if (!REPO_RE.test(repo)) {
    throw new Error(`Invalid repository slug '${repo}'`);
  }
  return { prNumber, method, dryRun, deleteBranch, repo };
}

function main() {
  const { prNumber, method, dryRun, deleteBranch, repo } = parseCli(
    process.argv.slice(2)
  );
  const snapshot = fetchLiveSnapshot(repo, prNumber);
  const verdict = evaluateMergeReadiness(snapshot);
  if (!verdict.ok) {
    console.error(
      `❌ Refusing to merge PR #${prNumber} (${snapshot.pr?.headRefOid?.slice(0, 10) ?? 'unknown'}):`
    );
    for (const reason of verdict.reasons) {
      console.error(`   - ${reason}`);
    }
    process.exit(1);
  }
  if (dryRun) {
    console.log(
      `✅ PR #${prNumber} (${snapshot.pr.headRefOid}) passed all local branch-protection gates.`
    );
    return;
  }
  const mergeArgs = [
    'pr',
    'merge',
    String(prNumber),
    '--repo',
    repo,
    method,
    '--match-head-commit',
    snapshot.pr.headRefOid,
  ];
  if (deleteBranch) mergeArgs.push('--delete-branch');
  execFileSync('gh', mergeArgs, { stdio: 'inherit' });
}

const isMain =
  process.argv[1] &&
  realpathSync(process.argv[1]) ===
    realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
