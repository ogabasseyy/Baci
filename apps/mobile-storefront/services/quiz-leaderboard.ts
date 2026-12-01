import { quizLeaderboardResponseSchema } from '@/schemas/quiz-schemas';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForEvent } from './quiz-edge-session';
import { QUIZ_REQUEST_TIMEOUT_MS } from './quiz-request';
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
  if (!edgeSession) return null;

  const query = new URLSearchParams({ eventId }).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeSession.edgeBaseUrl}/api/quiz/leaderboard?${query}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Baci-Quiz-Contract': '2',
          'X-Baci-Quiz-Ticket': edgeSession.ticket,
        },
        signal: controller.signal,
      }
    );
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const parsed = quizLeaderboardResponseSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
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
