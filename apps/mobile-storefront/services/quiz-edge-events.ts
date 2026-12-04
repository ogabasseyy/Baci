import Constants from 'expo-constants';
import { quizEventsResponseSchema } from '@/schemas/quiz-schemas';
import { getQuizAuthHeaders } from '@/services/quiz-auth-headers';
import {
  isSafeQuizEdgeBaseUrl,
  QUIZ_EDGE_READ_TIMEOUT_MS,
  QUIZ_REQUEST_TIMEOUT_MS,
} from '@/services/quiz-request';
import type { QuizEvent } from '@/services/quiz-types';

const EDGE_EVENTS_PAGE_LIMIT = 50;
const MAX_EDGE_PAGES = 20;

function getConfiguredQuizEdgeBaseUrl(): string | null {
  const extra = Constants.expoConfig?.extra as
    | Record<string, unknown>
    | undefined;
  const extraUrl =
    typeof extra?.quizEdgeUrl === 'string' ? extra.quizEdgeUrl.trim() : '';
  const raw = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL?.trim() || extraUrl;
  if (!raw || !isSafeQuizEdgeBaseUrl(raw)) return null;
  return raw.replace(/\/+$/, '');
}

function buildEdgePagePath(
  pathOrBuilder:
    | string
    | ((pagination: { limit: number; offset: number }) => string),
  offset: number
): string {
  if (typeof pathOrBuilder === 'function') {
    return pathOrBuilder({ limit: EDGE_EVENTS_PAGE_LIMIT, offset });
  }
  const url = new URL(pathOrBuilder, 'https://edge.local');
  url.searchParams.set('limit', String(EDGE_EVENTS_PAGE_LIMIT));
  url.searchParams.set('offset', String(offset));
  return `${url.pathname}${url.search}`;
}

/**
 * Attempts to read the merchant's current quiz events snapshot from Cloudflare
 * Edge (`GET /api/quiz/events?...`) to avoid Vercel + Supabase spikes during
 * the waiting-room `startsAt` transition. Returns `null` when unconfigured,
 * unavailable, empty, or when the merchant currently has active invite-gated
 * test quizzes (`X-Baci-Quiz-Has-Test-Events: 1`), so origin fallback handles
 * personalized invite-only test events cleanly.
 */
export async function fetchQuizEventsFromEdge(
  pathOrBuilder:
    | string
    | ((pagination: { limit: number; offset: number }) => string),
  options?: { admissionTicket?: string | null }
): Promise<QuizEvent[] | null> {
  const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl();
  const ticket = options?.admissionTicket?.trim();
  if (!edgeBaseUrl || !ticket) return null;

  const events: QuizEvent[] = [];
  const seenIds = new Set<string>();
  let snapshotVersion: string | null = null;
  let offset = 0;

  for (let page = 0; page < MAX_EDGE_PAGES; page += 1) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      QUIZ_EDGE_READ_TIMEOUT_MS
    );
    try {
      const pagePath = buildEdgePagePath(pathOrBuilder, offset);
      const response = await fetch(`${edgeBaseUrl}${pagePath}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Baci-Quiz-Ticket': ticket,
          'X-Baci-Quiz-Pass-Version': 'bqp1',
        },
        signal: controller.signal,
      });
      if (!response.ok) return null;
      if (response.headers?.get?.('X-Baci-Quiz-Has-Test-Events') === '1') {
        return null;
      }
      const pageVersion =
        response.headers?.get?.('X-Baci-Quiz-Snapshot-Version') ?? null;
      if (page === 0) {
        snapshotVersion = pageVersion;
      } else if (
        snapshotVersion === null ||
        pageVersion === null ||
        pageVersion !== snapshotVersion
      ) {
        // Snapshot changed or lacked a version header across pages; fall back to origin.
        return null;
      }
      const payload = await response.json().catch(() => null);
      const parsed = quizEventsResponseSchema.safeParse(payload);
      if (!parsed.success) return null;
      const receivedAtMs = Date.now();
      for (const event of parsed.data.events) {
        if (seenIds.has(event.id)) {
          return null;
        }
        seenIds.add(event.id);
        events.push({
          ...event,
          serverNow: parsed.data.serverNow,
          serverNowReceivedAtMs: receivedAtMs,
        });
      }

      if (
        !parsed.data.pagination?.hasMore ||
        parsed.data.pagination.nextOffset === null
      ) {
        return events.length > 0 ? events : null;
      }
      if (parsed.data.pagination.nextOffset <= offset) {
        return null;
      }
      offset = parsed.data.pagination.nextOffset;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // Page cap exhausted while hasMore was still true; fall back to origin.
  return null;
}

/**
 * Requests a stateless HMAC attestation challenge directly from Cloudflare Edge
 * (`POST /api/quiz/attestation/challenge`) using the caller's Supabase bearer
 * JWT (verified locally via cached JWKS on Cloudflare).
 */
export async function requestQuizEdgeAttestationNonce(
  edgeBaseUrl: string,
  eventId: string
): Promise<string | null> {
  if (!isSafeQuizEdgeBaseUrl(edgeBaseUrl)) return null;
  const authResult = await getQuizAuthHeaders().catch(() => null);
  const authorization = authResult?.headers.Authorization;
  if (!authorization) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/attestation/challenge`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: authorization,
        },
        body: JSON.stringify({ eventId }),
        signal: controller.signal,
      }
    );
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as {
      nonce?: unknown;
    } | null;
    return typeof payload?.nonce === 'string' && payload.nonce.trim().length > 0
      ? payload.nonce.trim()
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runWithEdgeAttestationRetry<T>(
  edgeBaseUrl: string,
  eventId: string,
  run: (extraHeaders?: Record<string, string>) => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (code !== 'QUIZ_ATTESTATION_REQUIRED') throw error;
    const nonce = await requestQuizEdgeAttestationNonce(edgeBaseUrl, eventId);
    if (!nonce) throw error;
    return run({ 'X-Baci-Quiz-Attestation-Nonce': nonce });
  }
}
