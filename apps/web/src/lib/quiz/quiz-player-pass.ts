import { createHash, createHmac } from 'node:crypto';

const PASS_PREFIX = 'bqp1';

/** 7-day player pass TTL so shoppers pre-warm before quiz night while limiting age/profile staleness. */
export const QUIZ_PLAYER_PASS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface QuizPlayerPassClaims {
  userId: string;
  customerId: string;
  merchantId: string;
  leaderboardUsername: string;
  normalizedEmailHash?: string;
  ageVerified: true;
  issuedAtMs: number;
  expiresAtMs: number;
}

/**
 * Mirrors `public.quiz_normalize_email` in PostgreSQL so edge alias limits
 * collapse Gmail dots/plus tags and `googlemail.com` identically to origin.
 */
export function normalizeQuizEmail(
  email: string | null | undefined
): string | null {
  const trimmed = (email ?? '').trim().toLowerCase();
  if (!trimmed) return null;
  const parts = trimmed.split('@');
  if (parts.length !== 2) return null;
  let local = parts[0] ?? '';
  let domain = parts[1] ?? '';
  if (!local || !domain) return null;
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    local = (local.split('+')[0] ?? '').replaceAll('.', '');
  }
  return local ? `${local}@${domain}` : null;
}

export function hashNormalizedQuizEmail(
  email: string | null | undefined
): string | null {
  const normalized = normalizeQuizEmail(email);
  if (!normalized) return null;
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Signs an HMAC-SHA256 Quiz Player Pass (`bqp1.<payload>.<sig>`) using
 * `QUIZ_TICKET_SECRET`. Verified directly by the Cloudflare Worker during
 * edge check-in so 800k players don't hit Postgres `customers` on quiz night.
 */
export function signQuizPlayerPass(
  input: Omit<QuizPlayerPassClaims, 'issuedAtMs' | 'expiresAtMs'> & {
    nowMs?: number;
    ttlMs?: number;
  },
  secret: string
): string {
  const nowMs = input.nowMs ?? Date.now();
  const payload: QuizPlayerPassClaims = {
    userId: input.userId,
    customerId: input.customerId,
    merchantId: input.merchantId,
    leaderboardUsername: input.leaderboardUsername,
    ...(input.normalizedEmailHash
      ? { normalizedEmailHash: input.normalizedEmailHash }
      : {}),
    ageVerified: input.ageVerified,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + (input.ttlMs ?? QUIZ_PLAYER_PASS_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signingInput = `${PASS_PREFIX}.${encoded}`;
  const sig = createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sig}`;
}

export type OriginEdgeAdmissionSyncResult =
  | { ok: true; reused: boolean }
  | { ok: false; status: number; code: string; error: string };

/**
 * Reserves/mirrors a live origin admission in the sharded Cloudflare edge
 * admission index so origin and edge enforce unified device & email limits.
 */
export async function syncOriginAdmissionToEdge(params: {
  edgeBaseUrl: string;
  coordinatorSecret: string;
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  admissionId?: string;
  deviceHash: string;
  checkInRequestId: string;
  normalizedEmailHash?: string;
  retentionExpiresAtMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<OriginEdgeAdmissionSyncResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetchImpl(
      `${params.edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventId: params.eventId,
          merchantId: params.merchantId,
          customerId: params.customerId,
          userId: params.userId,
          ...(params.admissionId ? { admissionId: params.admissionId } : {}),
          deviceHash: params.deviceHash,
          checkInRequestId: params.checkInRequestId,
          ...(params.normalizedEmailHash
            ? { normalizedEmailHash: params.normalizedEmailHash }
            : {}),
          ...(params.retentionExpiresAtMs !== undefined
            ? { retentionExpiresAtMs: params.retentionExpiresAtMs }
            : {}),
        }),
        signal: controller.signal,
      }
    );
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        reused?: unknown;
      } | null;
      return { ok: true, reused: data?.reused === true };
    }
    const err = (await res.json().catch(() => null)) as {
      code?: string;
      error?: string;
    } | null;
    return {
      ok: false,
      status: res.status >= 400 ? res.status : 503,
      code: err?.code || 'QUIZ_ADMISSION_SYNC_FAILED',
      error: err?.error || 'Could not synchronize quiz admission with edge',
    };
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'QUIZ_ADMISSION_SYNC_UNAVAILABLE',
      error: 'Quiz edge admission sync is temporarily unavailable',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Releases a fresh edge admission reservation when the subsequent origin
 * PostgreSQL check-in RPC fails. Best-effort and guarded by `checkInRequestId`.
 */
export async function releaseOriginAdmissionOnEdge(params: {
  edgeBaseUrl: string;
  coordinatorSecret: string;
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetchImpl(
      `${params.edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'release',
          eventId: params.eventId,
          customerId: params.customerId,
          checkInRequestId: params.checkInRequestId,
        }),
        signal: controller.signal,
      }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
