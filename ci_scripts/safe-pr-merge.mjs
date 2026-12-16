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

const parseMs = (v) =>
  typeof v === 'string' && v ? Date.parse(v) : Number.NaN;

function extractCodexState(comments, reviews, headRefOid) {
  let latestState = null;
  let latestStateMs = Number.NaN;
  let hasReceipt = false;
  let latestReceiptMs = Number.NaN;

  for (const comment of comments ?? []) {
    if (!CODEX_AUTHORS.has(comment?.author)) continue;
    const body = String(comment?.body ?? '');
    const commentMs = parseMs(comment?.updatedAt || comment?.createdAt);
    const stateMatch =
      /<!--\s*codex-review-state:v1\s+(\{[^\n]*?\})\s*-->/.exec(body);
    if (stateMatch) {
      try {
        latestState = JSON.parse(stateMatch[1]);
        latestStateMs = commentMs;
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
      if (
        !Number.isFinite(latestReceiptMs) ||
        (Number.isFinite(commentMs) && commentMs > latestReceiptMs)
      ) {
        latestReceiptMs = commentMs;
      }
    }
  }

  let hasFindingReview = false;
  let latestFindingMs = Number.NEGATIVE_INFINITY;
  for (const r of reviews ?? []) {
    if (!CODEX_AUTHORS.has(r?.author) || r?.commit !== headRefOid) continue;
    if (r?.state === 'CHANGES_REQUESTED') {
      return {
        clean: false,
        reason: `Codex requested changes on ${headRefOid.slice(0, 10)}`,
      };
    }
    const body = String(r?.body ?? '');
    if (
      body.includes('Here are some automated review suggestions') ||
      body.includes('codex-code-review-finding:v1')
    ) {
      hasFindingReview = true;
      const ms = parseMs(r?.submittedAt);
      latestFindingMs = Number.isFinite(ms)
        ? Math.max(latestFindingMs, ms)
        : Number.POSITIVE_INFINITY;
    }
  }

  if (
    hasFindingReview &&
    !(
      hasReceipt &&
      Number.isFinite(latestFindingMs) &&
      Number.isFinite(latestReceiptMs) &&
      latestReceiptMs > latestFindingMs &&
      Number.isFinite(latestStateMs) &&
      latestStateMs > latestFindingMs
    )
  ) {
    return {
      clean: false,
      reason: `Contradictory Codex findings review exists on ${headRefOid.slice(0, 10)}`,
    };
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

  if (hasReceipt) return { clean: true, reason: '' };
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
  const scopeRun = latestByName.get('Detect Semgrep scope');
  const semgrepScopeClean =
    scopeRun &&
    String(scopeRun.status).toLowerCase() === 'completed' &&
    String(scopeRun.conclusion).toLowerCase() === 'success';
  for (const required of REQUIRED_CHECKS) {
    const run = latestByName.get(required);
    if (!run) {
      reasons.push(
        `Required check '${required}' is missing on ${headSha.slice(0, 10)}`
      );
      continue;
    }
    const status = String(run.status).toLowerCase();
    const conclusion = String(run.conclusion).toLowerCase();
    const validSemgrepSkip =
      required === 'Semgrep SAST' &&
      status === 'completed' &&
      conclusion === 'skipped' &&
      Boolean(semgrepScopeClean);
    if (
      !validSemgrepSkip &&
      (status !== 'completed' || conclusion !== 'success')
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

const USAGE =
  'Usage: node ci_scripts/safe-pr-merge.mjs <pr> [--squash|--rebase] [--delete-branch] [--dry-run] [--repo owner/repo]';

function parseCli(argv) {
  let prNumber = null;
  let method = '--squash';
  let dryRun = false;
  let deleteBranch = false;
  let repo = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (/^\d+$/.test(arg) && prNumber === null) prNumber = Number(arg);
    else if (arg === '--squash' || arg === '--rebase') method = arg;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--delete-branch') deleteBranch = true;
    else if (arg === '--repo' && argv[i + 1]) repo = argv[++i];
    else throw new Error(`Unsupported flag '${arg}'. ${USAGE}`);
  }
  if (!prNumber) throw new Error(`Missing PR number. ${USAGE}`);
  if (!repo)
    repo = ghJson(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;
  if (!REPO_RE.test(repo)) throw new Error(`Invalid repository slug '${repo}'`);
  return { prNumber, method, dryRun, deleteBranch, repo };
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  const snapshot = fetchLiveSnapshot(opts.repo, opts.prNumber);
  const verdict = evaluateMergeReadiness(snapshot);
  if (!verdict.ok) {
    const shortSha = snapshot.pr?.headRefOid?.slice(0, 10) ?? 'unknown';
    console.error(`❌ Refusing to merge PR #${opts.prNumber} (${shortSha}):`);
    for (const reason of verdict.reasons) console.error(`   - ${reason}`);
    process.exit(1);
  }
  if (opts.dryRun) {
    console.log(
      `✅ PR #${opts.prNumber} (${snapshot.pr.headRefOid}) passed all local branch-protection gates.`
    );
    return;
  }
  const mergeArgs = [
    'pr',
    'merge',
    String(opts.prNumber),
    '--repo',
    opts.repo,
    opts.method,
    '--match-head-commit',
    snapshot.pr.headRefOid,
    ...(opts.deleteBranch ? ['--delete-branch'] : []),
  ];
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
