import { quizV2ActiveAttemptResponseSchema } from '@/schemas/quiz-schemas';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForEvent } from './quiz-edge-session';
import { recoverQuizEdgeAttempt } from './quiz-edge-transport';
import {
  type QuizActiveAttemptResponse,
  type QuizEventBackendMode,
  QuizServiceError,
  type QuizServiceOptions,
} from './quiz-types';

export interface RecoverQuizAttemptInput extends QuizServiceOptions {
  backendMode?: QuizEventBackendMode;
  deviceFingerprint?: string | null;
  eventId: string;
  expectedUserId: string;
}

export async function recoverActiveQuizAttempt({
  backendMode: _backendMode,
  baseUrl,
  deviceFingerprint,
  eventId,
  expectedUserId,
}: RecoverQuizAttemptInput): Promise<QuizActiveAttemptResponse> {
  const edgeSession = await resolveQuizEdgeSessionForEvent(
    eventId,
    expectedUserId
  );
  if (edgeSession) {
    try {
      const recovered = await recoverQuizEdgeAttempt(
        edgeSession,
        eventId,
        expectedUserId
      );
      if (recovered) return recovered;
    } catch (error) {
      const endsAtMs = Date.parse(edgeSession.endsAt);
      const isExpiredTicketError =
        error instanceof QuizServiceError &&
        (error.status === 401 || error.status === 403) &&
        Number.isFinite(endsAtMs) &&
        Date.now() >= endsAtMs;
      if (!isExpiredTicketError) throw error;
      // Keep the attempt session for terminal result reads with a longer grace period.
    }
  }
  const query = new URLSearchParams({ eventId }).toString();
  return requestQuizV2(
    `/api/quiz/attempts/active?${query}`,
    { method: 'GET' },
    quizV2ActiveAttemptResponseSchema,
    { baseUrl, deviceFingerprint, expectedUserId }
  );
}
