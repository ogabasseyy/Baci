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
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
      nextCheckInRequestId?: string;
    };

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
  clearEmailHash?: string;
  retentionExpiresAtMs?: number;
  provisional?: boolean;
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
          ...(params.clearEmailHash
            ? { clearEmailHash: params.clearEmailHash }
            : {}),
          ...(params.retentionExpiresAtMs !== undefined
            ? { retentionExpiresAtMs: params.retentionExpiresAtMs }
            : {}),
          ...(params.provisional ? { provisional: true } : {}),
        }),
        signal: controller.signal,
      }
    );
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        ok?: unknown;
        reused?: unknown;
      } | null;
      if (data?.ok !== true || typeof data.reused !== 'boolean') {
        return {
          ok: false,
          status: 502,
          code: 'QUIZ_ADMISSION_SYNC_INVALID_RESPONSE',
          error: 'Edge admission sync returned an invalid response',
        };
      }
      return { ok: true, reused: data.reused };
    }
    const err = (await res.json().catch(() => null)) as {
      code?: string;
      error?: string;
      nextCheckInRequestId?: unknown;
    } | null;
    return {
      ok: false,
      status: res.status >= 400 ? res.status : 503,
      code: err?.code || 'QUIZ_ADMISSION_SYNC_FAILED',
      error: err?.error || 'Could not synchronize quiz admission with edge',
      ...(typeof err?.nextCheckInRequestId === 'string' &&
      err.nextCheckInRequestId.trim()
        ? { nextCheckInRequestId: err.nextCheckInRequestId.trim() }
        : {}),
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

async function postEdgeAdmissionActionWithRetry(
  edgeBaseUrl: string,
  coordinatorSecret: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const res = await fetchImpl(
        `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${coordinatorSecret}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        }
      );
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          ok?: unknown;
        } | null;
        if (data?.ok === true) return true;
      }
    } catch {
      // Retry transient failure.
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

/**
 * Releases a provisional edge reservation when the origin PostgreSQL RPC rolls back.
 * Retries up to 3 times; any surviving provisional reservation also auto-expires in 30s.
 */
export function releaseOriginAdmissionOnEdge(params: {
  edgeBaseUrl: string;
  coordinatorSecret: string;
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  rootCheckInRequestId?: string;
  deviceHash?: string;
  normalizedEmailHash?: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  return postEdgeAdmissionActionWithRetry(
    params.edgeBaseUrl,
    params.coordinatorSecret,
    {
      action: 'release',
      eventId: params.eventId,
      customerId: params.customerId,
      checkInRequestId: params.checkInRequestId,
      ...(params.rootCheckInRequestId
        ? { rootCheckInRequestId: params.rootCheckInRequestId }
        : {}),
      ...(params.deviceHash ? { deviceHash: params.deviceHash } : {}),
      ...(params.normalizedEmailHash
        ? { normalizedEmailHash: params.normalizedEmailHash }
        : {}),
    },
    params.fetchImpl
  );
}

/**
 * Finalizes a provisional edge reservation after PostgreSQL commits and extends
 * retention on customer/device/email shards through `endsAt + 7d`.
 */
export function finalizeOriginAdmissionOnEdge(params: {
  edgeBaseUrl: string;
  coordinatorSecret: string;
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  admissionId?: string;
  deviceHash?: string;
  retentionExpiresAtMs: number;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  return postEdgeAdmissionActionWithRetry(
    params.edgeBaseUrl,
    params.coordinatorSecret,
    {
      action: 'finalize',
      eventId: params.eventId,
      customerId: params.customerId,
      checkInRequestId: params.checkInRequestId,
      ...(params.admissionId ? { admissionId: params.admissionId } : {}),
      ...(params.deviceHash ? { deviceHash: params.deviceHash } : {}),
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    },
    params.fetchImpl
  );
}
