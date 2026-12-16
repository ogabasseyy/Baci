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

export function inspectBaseTimeline(snapshot, baseName) {
  if (
    snapshot?.baseTimelineTruncated ||
    !Array.isArray(snapshot?.baseChangeEvents)
  ) {
    return {
      error: 'Base-change timeline is missing or truncated (fail-closed)',
      latestMs: null,
      latestIso: null,
      hasBaseRefChange: false,
    };
  }
  let latestMs = null;
  let latestIso = null;
  let latestRetarget = null;
  for (const ev of snapshot.baseChangeEvents) {
    const normalizedType = BASE_EVENT_TYPES[ev?.type ?? ev?.__typename];
    if (!normalizedType) {
      return {
        error: `Base-change timeline contains unrecognized event type '${ev?.type ?? ev?.__typename ?? 'missing'}' (fail-closed)`,
        latestMs: null,
        latestIso: null,
        hasBaseRefChange: false,
      };
    }
    const ms = Date.parse(ev?.createdAt ?? '');
    if (!Number.isFinite(ms)) {
      return {
        error: 'Base-change timeline contains invalid timestamp (fail-closed)',
        latestMs: null,
        latestIso: null,
        hasBaseRefChange: false,
      };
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
    return {
      error: `Base-change timeline records '${latestRetarget.currentRefName}', but PR targets '${baseName}'`,
      latestMs,
      latestIso,
      hasBaseRefChange: true,
    };
  }
  return {
    error: null,
    latestMs,
    latestIso,
    hasBaseRefChange: Boolean(latestRetarget),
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

  let minCleanMs = null;
  if (baseGate.latestMs !== null) {
    if (baseGate.hasBaseRefChange) {
      const reqTimes = normalized.issueComments
        .filter((c) => CODEX_REQUEST_RE.test(c.body))
        .map((c) => Date.parse(c.created_at))
        .filter((ms) => Number.isFinite(ms) && ms > baseGate.latestMs);
      if (reqTimes.length === 0) {
        return {
          clean: false,
          reason: `Base retargeted to '${baseGate.baseName}' at ${baseGate.latestIso}; request a fresh '@codex review'`,
        };
      }
      minCleanMs = Math.max(...reqTimes);
    } else {
      minCleanMs = baseGate.latestMs + 1;
    }
  }

  const filtered = evidence
    .filter((entry) => {
      if (minCleanMs === null || entry.kind !== 'clean') return true;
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
  if (
    verdict.state !== 'clean' &&
    minCleanMs !== null &&
    verdict.state === 'none'
  ) {
    return {
      clean: false,
      reason: `Codex clean review predates base change to '${baseGate.baseName}' at ${baseGate.latestIso}; wait for fresh Codex review`,
    };
  }
  return { clean: verdict.state === 'clean', reason: verdict.reason };
}
