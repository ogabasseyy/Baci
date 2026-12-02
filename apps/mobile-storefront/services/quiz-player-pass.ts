import { supabase } from '@/lib/supabase';
import { getEdgeQuizAttestationHeaders } from './quiz-app-attestation';
import {
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
} from './quiz-edge-session';
import {
  clearQuizPlayerPass,
  getCachedQuizPlayerPass,
  isPassExpiredLocally,
  rememberEventMerchant,
  resetEventMerchantCacheForTests,
  resolveCachedEventMerchant,
  saveQuizPlayerPass as saveQuizPlayerPassInStore,
} from './quiz-player-pass-store';
import {
  isSafeQuizEdgeBaseUrl,
  QUIZ_CONTRACT_HEADER,
  QUIZ_CONTRACT_VERSION,
  QUIZ_EDGE_READ_TIMEOUT_MS,
} from './quiz-request';

export function saveQuizPlayerPass(
  userId: string,
  pass: string,
  merchantId = 'default',
  eventId?: string
): void {
  saveQuizPlayerPassInStore(userId, pass, merchantId, eventId);
  if (userId && eventId) {
    originFallbackEvents.delete(`${userId}:${eventId}`);
  }
}

export { clearQuizPlayerPass, getCachedQuizPlayerPass };

const FALLBACK_CACHE_TTL_MS = 60_000;
const PASS_INVALIDATION_CODES = new Set([
  'QUIZ_PLAYER_PASS_INVALID',
  'QUIZ_PLAYER_PASS_EXPIRED',
]);
const originFallbackEvents = new Map<string, number>();

export function resetEdgeCheckInFallbackCacheForTests(): void {
  originFallbackEvents.clear();
  resetEventMerchantCacheForTests();
}

function getConfiguredQuizEdgeUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL?.trim();
  if (!raw || !isSafeQuizEdgeBaseUrl(raw)) return null;
  return raw.replace(/\/+$/, '');
}

/**
 * Attempts a zero-Postgres Cloudflare Edge check-in for live quiz events when
 * `EXPO_PUBLIC_QUIZ_EDGE_URL` is configured and the player holds a cached
 * HMAC-signed Quiz Player Pass (`bqp1...`). Returns `null` to fall back cleanly
 * to origin check-in whenever the pass is missing/expired or edge declines.
 */
export async function tryEdgeCheckIn(params: {
  baseUrl?: string;
  mode?: 'live' | 'test';
  eventId: string;
  merchantId?: string;
  expectedUserId?: string;
  deviceFingerprint?: string | null;
  attestationHeaders?: Record<string, string> | null;
  body: Record<string, unknown>;
  nowMs?: number;
}): Promise<QuizEdgeCheckInSession | null> {
  const {
    baseUrl,
    mode,
    eventId,
    merchantId,
    expectedUserId,
    deviceFingerprint,
    attestationHeaders,
    body,
  } = params;
  const nowMs = params.nowMs ?? Date.now();
  // Explicit origin baseUrl overrides (e.g. tests or custom origin targets) intentionally bypass edge.
  if (mode !== 'live' || baseUrl) return null;
  const edgeBaseUrl = getConfiguredQuizEdgeUrl();
  if (!edgeBaseUrl || !expectedUserId || !deviceFingerprint) return null;

  const fallbackKey = `${expectedUserId}:${eventId}`;
  const fallbackUntil = originFallbackEvents.get(fallbackKey);
  if (fallbackUntil !== undefined) {
    if (nowMs < fallbackUntil) return null;
    originFallbackEvents.delete(fallbackKey);
  }

  const targetMerchant =
    merchantId ?? (await resolveCachedEventMerchant(eventId));
  const cachedPass = await getCachedQuizPlayerPass(
    expectedUserId,
    targetMerchant
  );
  if (!cachedPass) return null;
  if (isPassExpiredLocally(cachedPass.pass, nowMs)) {
    clearQuizPlayerPass(expectedUserId, cachedPass.merchantId);
    return null;
  }

  let accessToken: string | null = null;
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token && data.session.user.id === expectedUserId) {
      accessToken = data.session.access_token;
    }
  } catch {
    return null;
  }
  if (!accessToken) return null;

  const resolvedAttestation =
    attestationHeaders !== undefined
      ? attestationHeaders
      : await getEdgeQuizAttestationHeaders(edgeBaseUrl, accessToken, eventId);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_EDGE_READ_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeBaseUrl}/api/quiz/events/${encodeURIComponent(eventId)}/check-in`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          [QUIZ_CONTRACT_HEADER]: QUIZ_CONTRACT_VERSION,
          'X-Baci-Quiz-Device-Fingerprint': deviceFingerprint,
          'X-Baci-Quiz-Player-Pass': cachedPass.pass,
          ...(resolvedAttestation ?? {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      if (response.status === 422) {
        const errBody = (await response.json().catch(() => null)) as {
          code?: unknown;
        } | null;
        if (
          errBody?.code === 'QUIZ_EDGE_CHECK_IN_LIVE_ONLY' ||
          errBody?.code === 'QUIZ_EDGE_CHECK_IN_ORIGIN_REQUIRED'
        ) {
          originFallbackEvents.set(fallbackKey, nowMs + FALLBACK_CACHE_TTL_MS);
        }
      } else if (response.status === 401 || response.status === 403) {
        const errBody = (await response.json().catch(() => null)) as {
          code?: unknown;
        } | null;
        if (
          typeof errBody?.code === 'string' &&
          PASS_INVALIDATION_CODES.has(errBody.code)
        ) {
          clearQuizPlayerPass(expectedUserId, cachedPass.merchantId);
        } else if (
          errBody?.code === 'QUIZ_PLAYER_PASS_MISMATCH' ||
          errBody?.code === 'QUIZ_APP_ATTESTATION_REQUIRED' ||
          errBody?.code === 'QUIZ_PRODUCTION_NOT_APPROVED'
        ) {
          originFallbackEvents.set(fallbackKey, nowMs + FALLBACK_CACHE_TTL_MS);
        }
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizEdgeCheckInResponseSchema.safeParse(payload);
    if (!parsed.success) return null;
    rememberEventMerchant(eventId, parsed.data.merchantId);
    return {
      ...parsed.data,
      edgeBaseUrl: parsed.data.edgeBaseUrl.replace(/\/$/, ''),
      expectedUserId,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
