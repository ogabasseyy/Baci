import {
  CODEX_LOGIN,
  collectEvidence,
  isCodexAuthor,
} from '../.github/scripts/review-first-ci/codex-evidence.mjs';
import { evaluateVerdict } from '../.github/scripts/review-first-ci/codex-verdict.mjs';

const CODEX_REQUEST_RE = /(?:^|\s)@codex\s+review(?![ \t]+security\b)(?:\s|$)/i;
const SUMMARY_CODE_REVIEW_TIME_RE =
  /Code Review[\s\S]*?<relative-time[^>]*\bdatetime="([^"]+)"/i;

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

const BASE_EVENT_TYPES = Object.freeze({
  BaseRefChangedEvent: 'BASE_REF_CHANGED_EVENT',
  BaseRefForcePushedEvent: 'BASE_REF_FORCE_PUSHED_EVENT',
  BASE_REF_CHANGED_EVENT: 'BASE_REF_CHANGED_EVENT',
  BASE_REF_FORCE_PUSHED_EVENT: 'BASE_REF_FORCE_PUSHED_EVENT',
});

export function inspectBaseTimeline(snapshot, baseName, baseSha, headSha = '') {
  const fail = (error) => ({
    error,
    effectiveFloorMs: null,
    effectiveFloorIso: null,
    headPushMs: null,
    requiresExplicitRequest: false,
  });
  if (
    snapshot?.baseTimelineTruncated ||
    !Array.isArray(snapshot?.baseChangeEvents)
  ) {
    return fail('Base-change timeline is missing or truncated (fail-closed)');
  }
  let latestMs = null;
  let latestIso = null;
  let latestRetarget = null;
  for (const ev of snapshot.baseChangeEvents) {
    const normalizedType = BASE_EVENT_TYPES[ev?.type ?? ev?.__typename];
    if (!normalizedType) {
      return fail(
        `Base-change timeline contains unrecognized event type '${ev?.type ?? ev?.__typename ?? 'missing'}' (fail-closed)`
      );
    }
    const ms = Date.parse(ev?.createdAt ?? '');
    if (!Number.isFinite(ms)) {
      return fail(
        'Base-change timeline contains invalid timestamp (fail-closed)'
      );
    }
    if (latestMs === null || ms >= latestMs) {
      latestMs = ms;
      latestIso = ev.createdAt;
    }
    if (normalizedType === 'BASE_REF_CHANGED_EVENT') {
      if (!latestRetarget || ms >= latestRetarget.ms) {
        latestRetarget = { ms, currentRefName: ev.currentRefName ?? null };
      }
    }
  }
  if (
    latestRetarget?.currentRefName &&
    latestRetarget.currentRefName !== baseName
  ) {
    return fail(
      `Base-change timeline records '${latestRetarget.currentRefName}', but PR targets '${baseName}'`
    );
  }

  if (
    !Array.isArray(snapshot?.baseRefActivity) ||
    snapshot.baseRefActivity.length === 0
  ) {
    return fail('Base branch activity log is missing or empty (fail-closed)');
  }
  const latestTip = snapshot.baseRefActivity[0];
  const activitySha = String(latestTip?.after ?? '');
  if (baseSha && activitySha.toLowerCase() !== baseSha.toLowerCase()) {
    return fail(
      `Base branch activity tip '${activitySha.slice(0, 10) || 'missing'}' does not match pr.baseRefOid '${baseSha.slice(0, 10)}'`
    );
  }
  const tipMs = Date.parse(latestTip?.timestamp ?? '');
  if (!Number.isFinite(tipMs)) {
    return fail('Base branch activity tip has invalid timestamp (fail-closed)');
  }

  let effectiveFloorMs = tipMs;
  let effectiveFloorIso = latestTip.timestamp;
  if (latestMs !== null && latestMs >= effectiveFloorMs) {
    effectiveFloorMs = latestMs;
    effectiveFloorIso = latestIso;
  }

  const prCreatedMs = Date.parse(snapshot?.pr?.createdAt ?? '');
  const baseMovedAfterPrOpen =
    !Number.isFinite(prCreatedMs) || tipMs >= prCreatedMs;
  const latestHeadAct = Array.isArray(snapshot?.headRefActivity)
    ? snapshot.headRefActivity[0]
    : null;
  const rawHeadPushMs =
    !snapshot?.pr?.isCrossRepository &&
    headSha &&
    String(latestHeadAct?.after ?? '').toLowerCase() === headSha.toLowerCase()
      ? Date.parse(latestHeadAct?.timestamp ?? '')
      : Number.NaN;
  const headPushMs = Number.isFinite(rawHeadPushMs) ? rawHeadPushMs : null;
  const hasPreFloorPrRun = (snapshot?.checkRuns ?? []).some(
    (run) =>
      run?.baseSha &&
      (String(run.baseSha).toLowerCase() !== baseSha.toLowerCase() ||
        Date.parse(
          run?.runCreatedAt ?? run?.started_at ?? run?.startedAt ?? ''
        ) <= effectiveFloorMs)
  );
  const headPushedAfterFloor =
    headPushMs !== null && headPushMs > effectiveFloorMs && !hasPreFloorPrRun;
  const requiresExplicitRequest =
    Boolean(latestRetarget) || (baseMovedAfterPrOpen && !headPushedAfterFloor);

  return {
    error: null,
    effectiveFloorMs,
    effectiveFloorIso,
    headPushMs,
    requiresExplicitRequest,
  };
}

export async function evaluateCodexGate(snapshot, headSha, baseGate) {
  const normalized = normalizeCodexInputs(snapshot);
  const bodyById = new Map(normalized.issueComments.map((c) => [c.id, c.body]));
  const { evidence, unrecognized } = collectEvidence(normalized);
  const fatalUnrecognized = unrecognized.filter(
    (entry) => !entry.includes('unknown format')
  );
  if (fatalUnrecognized.length > 0) {
    return {
      clean: false,
      reason: `Unreadable Codex review metadata (${fatalUnrecognized[0]})`,
    };
  }
  for (const entry of evidence) {
    if (entry.source === 'summary') {
      const match = SUMMARY_CODE_REVIEW_TIME_RE.exec(
        bodyById.get(entry.id) ?? ''
      );
      if (match && Number.isFinite(Date.parse(match[1]))) entry.time = match[1];
    }
  }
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

  let minCleanMs = Math.max(
    baseGate.effectiveFloorMs + 1,
    baseGate.headPushMs ?? 0
  );
  if (baseGate.requiresExplicitRequest) {
    const reqTimes = normalized.issueComments
      .filter((c) => CODEX_REQUEST_RE.test(c.body))
      .map((c) => Date.parse(c.created_at))
      .filter((ms) => Number.isFinite(ms) && ms > baseGate.effectiveFloorMs);
    if (reqTimes.length === 0) {
      return {
        clean: false,
        reason: `Base '${baseGate.baseName}' updated at ${baseGate.effectiveFloorIso}; request a fresh '@codex review' for the current base`,
      };
    }
    minCleanMs = Math.max(...reqTimes);
  }

  const filtered = evidence
    .filter((entry) => {
      if (entry.kind !== 'clean') return true;
      const ms = Date.parse(entry.time);
      return Number.isFinite(ms) && ms >= minCleanMs;
    })
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  const verdict = await evaluateVerdict({
    evidence: filtered,
    headSha,
    resolveSha: async () => null,
    carryOver: async () => false,
  });
  if (verdict.state !== 'clean' && verdict.state === 'none') {
    return {
      clean: false,
      reason: `Codex clean review predates base '${baseGate.baseName}' update at ${baseGate.effectiveFloorIso}; wait for fresh Codex review`,
    };
  }
  return { clean: verdict.state === 'clean', reason: verdict.reason };
}

export function selectCanonicalCheckRuns(
  checkRuns,
  canonicalMap,
  isCanonicalFn,
  reasons
) {
  const latestByName = new Map();
  const seenCollisions = new Set();
  for (const run of checkRuns ?? []) {
    if (!run?.name) continue;
    if (canonicalMap[run.name] && !isCanonicalFn(run)) {
      const key = `${run.name}:${run?.workflowPath ?? 'unknown'}:${run?.app?.slug ?? run?.app?.id ?? 'unknown'}`;
      if (!seenCollisions.has(key)) {
        seenCollisions.add(key);
        reasons.push(
          `Check '${run.name}' has non-canonical provenance (app=${run?.app?.slug ?? run?.app?.id ?? 'unknown'}, workflow=${run?.workflowPath ?? 'unknown'})`
        );
      }
      continue;
    }
    const prev = latestByName.get(run.name);
    if (!prev || Number(run.id ?? 0) >= Number(prev.id ?? 0)) {
      latestByName.set(run.name, run);
    }
  }
  return latestByName;
}
