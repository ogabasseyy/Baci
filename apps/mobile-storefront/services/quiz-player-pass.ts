import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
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
const PASS_INVALIDATION_CODES = new Set([
  'QUIZ_PLAYER_PASS_INVALID',
  'QUIZ_PLAYER_PASS_EXPIRED',
  'QUIZ_PLAYER_PASS_MISMATCH',
]);
const memoryPasses = new Map<string, string>();
const originFallbackEvents = new Set<string>();

export function resetEdgeCheckInFallbackCacheForTests(): void {
  originFallbackEvents.clear();
}

export function saveQuizPlayerPass(userId: string, pass: string): void {
  if (!userId || !pass.startsWith('bqp1.')) return;
  memoryPasses.set(userId, pass);
  AsyncStorage.setItem(`${PLAYER_PASS_PREFIX}${userId}`, pass).catch(
    () => undefined
  );
}

export async function getCachedQuizPlayerPass(
  userId: string
): Promise<string | null> {
  if (!userId) return null;
  const cached = memoryPasses.get(userId);
  if (cached) return cached;
  try {
    const stored = await AsyncStorage.getItem(`${PLAYER_PASS_PREFIX}${userId}`);
    if (stored?.startsWith('bqp1.')) {
      memoryPasses.set(userId, stored);
      return stored;
    }
  } catch {
    // Storage read failure falls back cleanly to origin check-in.
  }
  return null;
}

export function clearQuizPlayerPass(userId: string): void {
  if (!userId) return;
  memoryPasses.delete(userId);
  AsyncStorage.removeItem(`${PLAYER_PASS_PREFIX}${userId}`).catch(
    () => undefined
  );
}

function getConfiguredQuizEdgeUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL?.trim();
  if (!raw || !isSafeQuizEdgeBaseUrl(raw)) return null;
  return raw.replace(/\/+$/, '');
}

/**
 * Attempts a zero-Supabase Cloudflare Edge check-in for live quiz events when
 * `EXPO_PUBLIC_QUIZ_EDGE_URL` is configured and the player holds a cached
 * 30-day HMAC-signed Quiz Player Pass (`bqp1...`). Returns `null` to fall back
 * cleanly to origin check-in whenever the pass is missing/expired or edge
 * declines (e.g. test mode, uncached event, or network/5xx).
 */
export async function tryEdgeCheckIn(params: {
  baseUrl?: string;
  mode?: 'live' | 'test';
  eventId: string;
  expectedUserId?: string;
  deviceFingerprint?: string | null;
  attestationHeaders?: Record<string, string> | null;
  body: Record<string, unknown>;
}): Promise<QuizEdgeCheckInSession | null> {
  const {
    baseUrl,
    mode,
    eventId,
    expectedUserId,
    deviceFingerprint,
    attestationHeaders,
    body,
  } = params;
  if (mode !== 'live' || baseUrl || originFallbackEvents.has(eventId)) {
    return null;
  }
  const edgeBaseUrl = getConfiguredQuizEdgeUrl();
  if (!edgeBaseUrl || !expectedUserId || !deviceFingerprint) return null;

  const playerPass = await getCachedQuizPlayerPass(expectedUserId);
  if (!playerPass) return null;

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
      : await getQuizAttestationHeaders(eventId, { baseUrl, expectedUserId });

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
          'X-Baci-Quiz-Player-Pass': playerPass,
          ...(resolvedAttestation ?? {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      if (response.status === 422) {
        originFallbackEvents.add(eventId);
      } else if (response.status === 401 || response.status === 403) {
        const errBody = (await response.json().catch(() => null)) as {
          code?: unknown;
        } | null;
        if (
          typeof errBody?.code === 'string' &&
          PASS_INVALIDATION_CODES.has(errBody.code)
        ) {
          clearQuizPlayerPass(expectedUserId);
        }
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizEdgeCheckInResponseSchema.safeParse(payload);
    if (!parsed.success) return null;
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
