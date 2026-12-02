import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';
import { getEdgeQuizAttestationHeaders } from './quiz-app-attestation';
import {
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
} from './quiz-edge-session';
import {
  isSafeQuizEdgeBaseUrl,
  QUIZ_CONTRACT_HEADER,
  QUIZ_CONTRACT_VERSION,
  QUIZ_EDGE_READ_TIMEOUT_MS,
} from './quiz-request';

const PLAYER_PASS_PREFIX = '@baci/quiz-player-pass:';
const LAST_MERCHANT_PREFIX = '@baci/quiz-player-pass-merchant:';
const EVENT_MERCHANT_PREFIX = '@baci/quiz-event-merchant:';
const FALLBACK_CACHE_TTL_MS = 60_000;
const PASS_INVALIDATION_CODES = new Set([
  'QUIZ_PLAYER_PASS_INVALID',
  'QUIZ_PLAYER_PASS_EXPIRED',
]);
const memoryPasses = new Map<string, string>();
const lastMerchantByUser = new Map<string, string>();
const eventMerchantByEvent = new Map<string, string>();
const originFallbackEvents = new Map<string, number>();

export function resetEdgeCheckInFallbackCacheForTests(): void {
  originFallbackEvents.clear();
  eventMerchantByEvent.clear();
}

function passStorageKey(userId: string, merchantId: string): string {
  return `${userId}:${merchantId}`;
}

export function saveQuizPlayerPass(
  userId: string,
  pass: string,
  merchantId = 'default',
  eventId?: string
): void {
  if (!userId || !pass.startsWith('bqp1.')) return;
  const key = passStorageKey(userId, merchantId);
  memoryPasses.set(key, pass);
  lastMerchantByUser.set(userId, merchantId);
  if (eventId) {
    eventMerchantByEvent.set(eventId, merchantId);
    AsyncStorage.setItem(
      `${EVENT_MERCHANT_PREFIX}${eventId}`,
      merchantId
    ).catch(() => undefined);
  }
  AsyncStorage.setItem(`${PLAYER_PASS_PREFIX}${key}`, pass).catch(
    () => undefined
  );
  AsyncStorage.setItem(`${LAST_MERCHANT_PREFIX}${userId}`, merchantId).catch(
    () => undefined
  );
}

export async function getCachedQuizPlayerPass(
  userId: string,
  merchantId?: string
): Promise<{ pass: string; merchantId: string } | null> {
  if (!userId) return null;
  let resolvedMerchant = merchantId ?? lastMerchantByUser.get(userId);
  if (!resolvedMerchant) {
    try {
      const storedMerchant = await AsyncStorage.getItem(
        `${LAST_MERCHANT_PREFIX}${userId}`
      );
      if (storedMerchant) {
        resolvedMerchant = storedMerchant;
        lastMerchantByUser.set(userId, storedMerchant);
      }
    } catch {
      // Storage read failure falls back cleanly to origin check-in.
    }
  }
  const targetMerchant = resolvedMerchant ?? 'default';
  const key = passStorageKey(userId, targetMerchant);
  const cached = memoryPasses.get(key);
  if (cached) return { pass: cached, merchantId: targetMerchant };
  try {
    const stored = await AsyncStorage.getItem(`${PLAYER_PASS_PREFIX}${key}`);
    if (stored?.startsWith('bqp1.')) {
      memoryPasses.set(key, stored);
      return { pass: stored, merchantId: targetMerchant };
    }
  } catch {
    // Storage read failure falls back cleanly to origin check-in.
  }
  return null;
}

export function clearQuizPlayerPass(userId: string, merchantId?: string): void {
  if (!userId) return;
  if (merchantId) {
    const key = passStorageKey(userId, merchantId);
    memoryPasses.delete(key);
    AsyncStorage.removeItem(`${PLAYER_PASS_PREFIX}${key}`).catch(
      () => undefined
    );
    return;
  }
  const prefix = `${userId}:`;
  for (const key of memoryPasses.keys()) {
    if (key.startsWith(prefix)) {
      memoryPasses.delete(key);
      AsyncStorage.removeItem(`${PLAYER_PASS_PREFIX}${key}`).catch(
        () => undefined
      );
    }
  }
  lastMerchantByUser.delete(userId);
  AsyncStorage.removeItem(`${LAST_MERCHANT_PREFIX}${userId}`).catch(
    () => undefined
  );
}

function isPassExpiredLocally(pass: string, nowMs: number): boolean {
  const seg = pass.split('.')[1];
  if (!seg) return false;
  try {
    const padded = seg
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(seg.length / 4) * 4, '=');
    const decoded = JSON.parse(atob(padded)) as { expiresAtMs?: unknown };
    return (
      typeof decoded.expiresAtMs === 'number' &&
      Number.isFinite(decoded.expiresAtMs) &&
      nowMs >= decoded.expiresAtMs
    );
  } catch {
    return false;
  }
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
  if (mode !== 'live' || baseUrl) return null;
  const edgeBaseUrl = getConfiguredQuizEdgeUrl();
  if (!edgeBaseUrl || !expectedUserId || !deviceFingerprint) return null;

  const fallbackKey = `${expectedUserId}:${eventId}`;
  const fallbackUntil = originFallbackEvents.get(fallbackKey);
  if (fallbackUntil !== undefined) {
    if (nowMs < fallbackUntil) return null;
    originFallbackEvents.delete(fallbackKey);
  }

  let targetMerchant = merchantId ?? eventMerchantByEvent.get(eventId);
  if (!targetMerchant) {
    try {
      const storedEventMerchant = await AsyncStorage.getItem(
        `${EVENT_MERCHANT_PREFIX}${eventId}`
      );
      if (storedEventMerchant) {
        targetMerchant = storedEventMerchant;
        eventMerchantByEvent.set(eventId, storedEventMerchant);
      }
    } catch {
      // Fall back to last merchant lookup below.
    }
  }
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
        originFallbackEvents.set(fallbackKey, nowMs + FALLBACK_CACHE_TTL_MS);
      } else if (response.status === 401 || response.status === 403) {
        const errBody = (await response.json().catch(() => null)) as {
          code?: unknown;
        } | null;
        if (
          typeof errBody?.code === 'string' &&
          PASS_INVALIDATION_CODES.has(errBody.code)
        ) {
          clearQuizPlayerPass(expectedUserId, cachedPass.merchantId);
        } else if (errBody?.code === 'QUIZ_PLAYER_PASS_MISMATCH') {
          originFallbackEvents.set(fallbackKey, nowMs + FALLBACK_CACHE_TTL_MS);
        }
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizEdgeCheckInResponseSchema.safeParse(payload);
    if (!parsed.success) return null;
    eventMerchantByEvent.set(eventId, parsed.data.merchantId);
    AsyncStorage.setItem(
      `${EVENT_MERCHANT_PREFIX}${eventId}`,
      parsed.data.merchantId
    ).catch(() => undefined);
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
