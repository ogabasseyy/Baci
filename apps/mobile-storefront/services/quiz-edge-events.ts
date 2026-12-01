import { quizEventsResponseSchema } from '@/schemas/quiz-schemas';
import { QUIZ_REQUEST_TIMEOUT_MS } from '@/services/quiz-request';
import type { QuizEvent } from '@/services/quiz-types';

function getConfiguredQuizEdgeBaseUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
      return null;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Attempts to read the merchant's current quiz events snapshot from Cloudflare
 * Edge (`GET /api/quiz/events?...`) to avoid Vercel + Supabase spikes during
 * the waiting-room `startsAt` transition. Returns `null` when unconfigured,
 * unavailable, or empty (so invite-only test quizzes still fall back cleanly
 * to origin).
 */
export async function fetchQuizEventsFromEdge(
  eventsPath: string
): Promise<QuizEvent[] | null> {
  const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl();
  if (!edgeBaseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${edgeBaseUrl}${eventsPath}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Baci-Quiz-Contract': '2',
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const parsed = quizEventsResponseSchema.safeParse(payload);
    if (!parsed.success || parsed.data.events.length === 0) return null;
    const receivedAtMs = Date.now();
    return parsed.data.events.map((event) => ({
      ...event,
      serverNow: parsed.data.serverNow,
      serverNowReceivedAtMs: receivedAtMs,
    }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
