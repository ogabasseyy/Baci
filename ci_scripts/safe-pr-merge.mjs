#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CODEX_LOGIN,
  collectEvidence,
  isCodexAuthor,
} from '../.github/scripts/review-first-ci/codex-evidence.mjs';
import { evaluateVerdict } from '../.github/scripts/review-first-ci/codex-verdict.mjs';
import { fetchLiveSnapshot, ghJson } from './safe-pr-merge-github.mjs';

export const REQUIRED_CHECKS = Object.freeze([
  'Build',
  'Quality Gate',
  'Semgrep SAST',
]);

const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const USAGE =
  'Usage: node ci_scripts/safe-pr-merge.mjs <pr> [--squash|--rebase] [--delete-branch] [--dry-run] [--repo owner/repo]';

function normalizeUser(item) {
  if (item?.user) return item.user;
  const login =
    item?.author === 'chatgpt-codex-connector' ? CODEX_LOGIN : item?.author;
  return login ? { login, type: 'Bot' } : undefined;
}

function normalizeCodexInputs(snapshot) {
  const issueComments = (snapshot?.issueComments ?? []).map((c, idx) => ({
    id: c?.id ?? idx + 1,
    user: normalizeUser(c),
    body: c?.body ?? '',
    created_at: c?.created_at ?? c?.createdAt ?? '1970-01-01T00:00:00Z',
    updated_at:
      c?.updated_at ??
      c?.updatedAt ??
      c?.created_at ??
      c?.createdAt ??
      '1970-01-01T00:00:00Z',
  }));
  const reviews = (snapshot?.reviews ?? []).map((r, idx) => ({
    id: r?.id ?? idx + 1,
    user: normalizeUser(r),
    state: r?.state ?? '',
    commit_id: r?.commit_id ?? r?.commit ?? null,
    submitted_at: r?.submitted_at ?? r?.submittedAt ?? '1970-01-01T00:00:00Z',
    body: r?.body ?? '',
  }));
  const reviewComments = (snapshot?.reviewComments ?? []).map((c, idx) => ({
    id: c?.id ?? idx + 1,
    user: normalizeUser(c),
    body: c?.body ?? '',
    commit_id: c?.commit_id ?? c?.commit ?? null,
    original_commit_id: c?.original_commit_id ?? null,
    created_at: c?.created_at ?? c?.createdAt ?? '1970-01-01T00:00:00Z',
  }));
  return { issueComments, reviews, reviewComments };
}

async function evaluateCodexGate(snapshot, headSha) {
  const normalized = normalizeCodexInputs(snapshot);
  const { evidence } = collectEvidence(normalized);
  for (const r of normalized.reviews) {
    if (isCodexAuthor(r.user) && r.state === 'CHANGES_REQUESTED') {
      evidence.push({
        kind: 'findings',
        sha: r.commit_id ? String(r.commit_id).toLowerCase() : null,
        time: r.submitted_at,
        source: 'review',
        id: r.id,
      });
    }
  }
  evidence.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const verdict = await evaluateVerdict({
    evidence,
    headSha,
    resolveSha: async () => null,
    carryOver: async () => false,
  });
  return { clean: verdict.state === 'clean', reason: verdict.reason };
}

export async function evaluateMergeReadiness(snapshot) {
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
    const codex = await evaluateCodexGate(snapshot, headSha);
    if (!codex.clean) reasons.push(codex.reason);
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
    if (/^\d+$/.test(arg) && prNumber === null) prNumber = Number(arg);
    else if (arg === '--squash' || arg === '--rebase') method = arg;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--delete-branch') deleteBranch = true;
    else if (arg === '--repo' && argv[i + 1]) repo = argv[++i];
    else throw new Error(`Unsupported flag '${arg}'. ${USAGE}`);
  }
  if (!prNumber) throw new Error(`Missing PR number. ${USAGE}`);
  if (!repo) {
    repo = ghJson(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;
  }
  if (!REPO_RE.test(repo)) throw new Error(`Invalid repository slug '${repo}'`);
  return { prNumber, method, dryRun, deleteBranch, repo };
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const snapshot = fetchLiveSnapshot(opts.repo, opts.prNumber);
  const verdict = await evaluateMergeReadiness(snapshot);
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
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
