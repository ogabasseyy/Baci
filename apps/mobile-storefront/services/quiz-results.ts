import { supabase } from '@/lib/supabase';
import { quizV2ResultResponseSchema } from '@/schemas/quiz-schemas';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForAttempt } from './quiz-edge-session';
import {
  isSafeQuizEdgeBaseUrl,
  QUIZ_EDGE_READ_TIMEOUT_MS,
} from './quiz-request';
import type { QuizServiceOptions, QuizV2Result } from './quiz-types';

export interface FetchQuizResultInput extends QuizServiceOptions {
  attemptId: string;
  expectedUserId: string;
  eventId?: string | null;
}

async function fetchQuizResultFromEdge(
  attemptId: string,
  expectedUserId: string,
  eventId: string | null | undefined
): Promise<QuizV2Result | null> {
  const edgeSession = await resolveQuizEdgeSessionForAttempt(
    attemptId,
    expectedUserId
  );
  if (
    !edgeSession ||
    edgeSession.expectedUserId !== expectedUserId ||
    (eventId && edgeSession.eventId !== eventId) ||
    !isSafeQuizEdgeBaseUrl(edgeSession.edgeBaseUrl)
  ) {
    return null;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Baci-Quiz-Contract': '2',
    'X-Baci-Quiz-Ticket': edgeSession.ticket,
  };
  try {
    const { data } = await supabase.auth.getSession();
    const sessionUserId = data.session?.user?.id;
    if (sessionUserId && sessionUserId !== expectedUserId) {
      return null;
    }
    if (data.session?.access_token && sessionUserId === expectedUserId) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  } catch {
    // Ticket auth alone suffices for all non-winner edge shard reads.
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, QUIZ_EDGE_READ_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeSession.edgeBaseUrl}/api/quiz/attempts/${encodeURIComponent(attemptId)}/result`,
      { method: 'GET', headers, signal: controller.signal }
    );
    if (!response.ok) {
      if (response.status !== 404) {
        console.warn('[quiz-edge] result read fallback', {
          attemptId,
          status: response.status,
        });
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizV2ResultResponseSchema.safeParse(payload);
    if (!parsed.success) {
      console.warn('[quiz-edge] result read invalid payload', { attemptId });
      return null;
    }
    // Only treat finalized edge results as a hit; unmaterialized/pending/
    // unavailable shard responses fall back to the authoritative origin.
    if (parsed.data.availability !== 'final') {
      return null;
    }
    return parsed.data;
  } catch (error) {
    console.warn('[quiz-edge] result read failed', {
      attemptId,
      reason: timedOut ? 'timeout' : 'network_error',
      error: error instanceof Error ? error.message : 'unknown',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchQuizResult({
  attemptId,
  baseUrl,
  eventId,
  expectedUserId,
}: FetchQuizResultInput): Promise<QuizV2Result> {
  const edgeResult = await fetchQuizResultFromEdge(
    attemptId,
    expectedUserId,
    eventId
  );
  if (edgeResult) return edgeResult;

  const eventQuery = eventId ? `?eventId=${encodeURIComponent(eventId)}` : '';
  return requestQuizV2(
    `/api/quiz/attempts/${encodeURIComponent(attemptId)}/result${eventQuery}`,
    { method: 'GET' },
    quizV2ResultResponseSchema,
    { baseUrl, expectedUserId }
  );
}
