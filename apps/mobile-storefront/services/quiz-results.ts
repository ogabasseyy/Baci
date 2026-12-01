import { supabase } from '@/lib/supabase';
import { quizV2ResultResponseSchema } from '@/schemas/quiz-schemas';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForAttempt } from './quiz-edge-session';
import { QUIZ_REQUEST_TIMEOUT_MS } from './quiz-request';
import type { QuizServiceOptions, QuizV2Result } from './quiz-types';

export interface FetchQuizResultInput extends QuizServiceOptions {
  attemptId: string;
  expectedUserId: string;
}

async function fetchQuizResultFromEdge(
  attemptId: string,
  expectedUserId: string
): Promise<QuizV2Result | null> {
  const edgeSession = await resolveQuizEdgeSessionForAttempt(
    attemptId,
    expectedUserId
  );
  if (!edgeSession) return null;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Baci-Quiz-Contract': '2',
    'X-Baci-Quiz-Ticket': edgeSession.ticket,
  };
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token && data.session.user.id === expectedUserId) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  } catch {
    // Ticket auth alone suffices for all non-winner edge shard reads.
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${edgeSession.edgeBaseUrl}/api/quiz/attempts/${encodeURIComponent(attemptId)}/result`,
      { method: 'GET', headers, signal: controller.signal }
    );
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const parsed = quizV2ResultResponseSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchQuizResult({
  attemptId,
  baseUrl,
  expectedUserId,
}: FetchQuizResultInput): Promise<QuizV2Result> {
  const edgeResult = await fetchQuizResultFromEdge(attemptId, expectedUserId);
  if (edgeResult) return edgeResult;

  return requestQuizV2(
    `/api/quiz/attempts/${encodeURIComponent(attemptId)}/result`,
    { method: 'GET' },
    quizV2ResultResponseSchema,
    { baseUrl, expectedUserId }
  );
}
