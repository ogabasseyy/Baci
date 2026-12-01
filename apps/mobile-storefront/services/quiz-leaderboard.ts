import { supabase } from '@/lib/supabase';
import { quizLeaderboardResponseSchema } from '@/schemas/quiz-schemas';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForEvent } from './quiz-edge-session';
import {
  isSafeQuizEdgeBaseUrl,
  QUIZ_EDGE_READ_TIMEOUT_MS,
} from './quiz-request';
import type { QuizLeaderboard, QuizServiceOptions } from './quiz-types';

export interface FetchQuizLeaderboardInput extends QuizServiceOptions {
  eventId: string;
  expectedUserId: string;
}

async function fetchQuizLeaderboardFromEdge(
  eventId: string,
  expectedUserId: string
): Promise<QuizLeaderboard | null> {
  const edgeSession = await resolveQuizEdgeSessionForEvent(
    eventId,
    expectedUserId
  );
  if (
    !edgeSession ||
    edgeSession.expectedUserId !== expectedUserId ||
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
    // Ticket auth alone suffices for edge shard leaderboard reads.
  }

  const query = new URLSearchParams({ eventId }).toString();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, QUIZ_EDGE_READ_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeSession.edgeBaseUrl}/api/quiz/leaderboard?${query}`,
      {
        method: 'GET',
        headers,
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      if (response.status !== 404) {
        console.warn('[quiz-edge] leaderboard read fallback', {
          eventId,
          status: response.status,
        });
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizLeaderboardResponseSchema.safeParse(payload);
    if (!parsed.success) {
      console.warn('[quiz-edge] leaderboard read invalid payload', { eventId });
      return null;
    }
    // Only treat published edge leaderboards as a hit; unmaterialized or
    // placeholder shard responses fall back to the authoritative origin.
    if (parsed.data.status !== 'published') {
      return null;
    }
    return parsed.data;
  } catch (error) {
    console.warn('[quiz-edge] leaderboard read failed', {
      eventId,
      reason: timedOut ? 'timeout' : 'network_error',
      error: error instanceof Error ? error.message : 'unknown',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchQuizLeaderboard({
  baseUrl,
  eventId,
  expectedUserId,
}: FetchQuizLeaderboardInput): Promise<QuizLeaderboard> {
  const edgeBoard = await fetchQuizLeaderboardFromEdge(eventId, expectedUserId);
  if (edgeBoard) return edgeBoard;

  const query = new URLSearchParams({ eventId }).toString();
  return requestQuizV2(
    `/api/quiz/leaderboard?${query}`,
    { method: 'GET' },
    quizLeaderboardResponseSchema,
    { baseUrl, expectedUserId }
  );
}
