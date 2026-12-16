#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  evaluateCodexGate,
  inspectBaseTimeline,
} from './safe-pr-merge-codex.mjs';
import {
  fetchLiveSnapshot,
  fetchPrIdentity,
  ghJson,
  verifyCheckRunBaseAndFreshness,
} from './safe-pr-merge-github.mjs';
import { evaluateMuseGate } from './safe-pr-merge-muse.mjs';

export const REQUIRED_CHECKS = Object.freeze([
  'Build',
  'Quality Gate',
  'Semgrep SAST',
]);

const SHA_RE = /^[0-9a-f]{40}$/i;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const USAGE =
  'Usage: node ci_scripts/safe-pr-merge.mjs <pr> [--squash|--rebase] [--delete-branch] [--dry-run] [--repo owner/repo] [--base branch] [--match-base-commit sha] [--owner-waive-muse reason]';

export async function evaluateMergeReadiness(snapshot, options = {}) {
  const reasons = [];
  const pr = snapshot?.pr;
  if (!pr || typeof pr !== 'object') {
    return { ok: false, reasons: ['Missing pull request metadata'] };
  }
  if (pr.state !== 'OPEN') {
    reasons.push(`Pull request state is '${pr.state}', expected 'OPEN'`);
  }
  if (pr.isDraft !== false) reasons.push('Pull request is still a draft');

  const headSha = String(pr.headRefOid ?? '');
  if (!SHA_RE.test(headSha)) reasons.push(`Invalid headRefOid '${headSha}'`);

  const baseName = String(pr.baseRefName ?? '');
  const expectedBase = String(
    options.expectedBaseRef ??
      snapshot?.expectedBaseRef ??
      snapshot?.defaultBranch ??
      'main'
  );
  if (!baseName || baseName !== expectedBase) {
    reasons.push(
      `Pull request targets base '${baseName || 'missing'}', expected '${expectedBase}'`
    );
  }
  const baseSha = String(pr.baseRefOid ?? '');
  const baseShaValid = SHA_RE.test(baseSha);
  if (!baseShaValid) {
    reasons.push(`Invalid baseRefOid '${baseSha}'`);
  } else {
    const expectedBaseOid =
      options.expectedBaseOid ?? snapshot?.expectedBaseOid ?? null;
    if (
      expectedBaseOid &&
      String(expectedBaseOid).toLowerCase() !== baseSha.toLowerCase()
    ) {
      reasons.push(
        `Pull request baseRefOid '${baseSha.slice(0, 10)}' does not match expected '${String(expectedBaseOid).slice(0, 10)}'`
      );
    }
    const cmpBase = String(snapshot?.compare?.base_commit?.sha ?? '');
    const mergeBase = String(snapshot?.compare?.merge_base_commit?.sha ?? '');
    if (
      cmpBase.toLowerCase() !== baseSha.toLowerCase() ||
      mergeBase.toLowerCase() !== baseSha.toLowerCase()
    ) {
      reasons.push(
        `Compare base identity does not match pr.baseRefOid '${baseSha.slice(0, 10)}'`
      );
    }
  }

  const behindBy = snapshot?.compare?.behind_by;
  const compareStatus = snapshot?.compare?.status;
  if (
    !Number.isInteger(behindBy) ||
    behindBy !== 0 ||
    (compareStatus !== 'ahead' && compareStatus !== 'identical')
  ) {
    reasons.push(
      `Branch is behind ${baseName || 'base'} by ${behindBy ?? 'unknown'} commit(s) (status=${compareStatus ?? 'unknown'}); rebase/sync first`
    );
  }

  const baseTimeline = inspectBaseTimeline(
    snapshot,
    baseName,
    baseShaValid ? baseSha : '',
    SHA_RE.test(headSha) ? headSha : ''
  );
  if (baseTimeline.error) reasons.push(baseTimeline.error);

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
    baseShaValid &&
    scopeRun &&
    String(scopeRun.status).toLowerCase() === 'completed' &&
    String(scopeRun.conclusion).toLowerCase() === 'success' &&
    !verifyCheckRunBaseAndFreshness(
      scopeRun,
      baseName,
      baseSha,
      baseTimeline.effectiveFloorMs
    );
  for (const required of REQUIRED_CHECKS) {
    const run = latestByName.get(required);
    if (!run) {
      reasons.push(
        `Required check '${required}' is missing on ${headSha.slice(0, 10)}`
      );
      continue;
    }
    if (baseShaValid) {
      const baseProblem = verifyCheckRunBaseAndFreshness(
        run,
        baseName,
        baseSha,
        baseTimeline.effectiveFloorMs
      );
      if (baseProblem) {
        reasons.push(`Required check '${required}' ${baseProblem}`);
        continue;
      }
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

  if (SHA_RE.test(headSha) && !baseTimeline.error) {
    const codex = await evaluateCodexGate(snapshot, headSha, {
      ...baseTimeline,
      baseName,
    });
    if (!codex.clean) reasons.push(codex.reason);

    const muse = evaluateMuseGate(
      snapshot,
      headSha,
      baseName,
      baseShaValid ? baseSha : '',
      baseTimeline,
      options.repo ?? ''
    );
    if (!muse.clean) {
      const waiver = String(options.ownerWaiveMuse ?? '').trim();
      const canWaive =
        waiver.length >= 12 && !muse.inFlight && !muse.hasActiveFindings;
      if (!canWaive) reasons.push(muse.reason);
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
  let expectedBaseRef = null;
  let expectedBaseOid = null;
  let ownerWaiveMuse = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (/^\d+$/.test(arg) && prNumber === null) prNumber = Number(arg);
    else if (arg === '--squash' || arg === '--rebase') method = arg;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--delete-branch') deleteBranch = true;
    else if (arg === '--repo' && argv[i + 1]) repo = argv[++i];
    else if (arg === '--base' && argv[i + 1]) expectedBaseRef = argv[++i];
    else if (arg === '--owner-waive-muse' && argv[i + 1]) {
      ownerWaiveMuse = argv[++i].trim();
      if (ownerWaiveMuse.length < 12) {
        throw new Error('--owner-waive-muse requires an explicit owner reason');
      }
    } else if (arg === '--match-base-commit' && argv[i + 1]) {
      expectedBaseOid = argv[++i];
      if (!SHA_RE.test(expectedBaseOid)) {
        throw new Error(`Invalid --match-base-commit SHA '${expectedBaseOid}'`);
      }
    } else throw new Error(`Unsupported flag '${arg}'. ${USAGE}`);
  }
  if (!prNumber) throw new Error(`Missing PR number. ${USAGE}`);
  if (!repo) {
    repo = ghJson(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner;
  }
  if (!REPO_RE.test(repo)) throw new Error(`Invalid repository slug '${repo}'`);
  return {
    prNumber,
    method,
    dryRun,
    deleteBranch,
    repo,
    expectedBaseRef,
    expectedBaseOid,
    ownerWaiveMuse,
  };
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const snapshot = fetchLiveSnapshot(opts.repo, opts.prNumber);
  const verdict = await evaluateMergeReadiness(snapshot, opts);
  if (!verdict.ok) {
    const shortSha = snapshot.pr?.headRefOid?.slice(0, 10) ?? 'unknown';
    console.error(`❌ Refusing to merge PR #${opts.prNumber} (${shortSha}):`);
    for (const reason of verdict.reasons) console.error(`   - ${reason}`);
    process.exit(1);
  }
  if (opts.dryRun) {
    console.log(
      `✅ PR #${opts.prNumber} (${snapshot.pr.headRefOid} -> ${snapshot.pr.baseRefName}@${snapshot.pr.baseRefOid.slice(0, 10)}) passed all local branch-protection gates.`
    );
    return;
  }
  const latestPr = fetchPrIdentity(opts.repo, opts.prNumber);
  if (
    latestPr.state !== 'OPEN' ||
    latestPr.isDraft !== false ||
    latestPr.headRefOid !== snapshot.pr.headRefOid ||
    latestPr.baseRefName !== snapshot.pr.baseRefName ||
    latestPr.baseRefOid !== snapshot.pr.baseRefOid
  ) {
    console.error(
      `❌ PR #${opts.prNumber} head/base state changed during merge verification; aborting.`
    );
    process.exit(1);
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
