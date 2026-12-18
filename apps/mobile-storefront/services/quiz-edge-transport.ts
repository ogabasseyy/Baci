import { fetch as expoFetch } from 'expo/fetch';
import type { z } from 'zod';
import {
  quizV2ActiveAttemptResponseSchema,
  quizV2AttemptResponseSchema,
} from '@/schemas/quiz-schemas';
import { getConfiguredQuizEdgeBaseUrl } from './get-configured-quiz-edge-base-url';
import { isUsableEdgeTicketSession } from './is-usable-edge-ticket-session';
import { runWithEdgeAttestationRetry } from './quiz-edge-events';
import {
  clearQuizEdgeSession,
  getQuizEdgeSession,
  getQuizEdgeSessionForAttempt,
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
  resolveQuizEdgeSessionForAttempt,
  saveQuizEdgeAttemptSession,
} from './quiz-edge-session';
import {
  getQuizAppMetadata,
  QUIZ_CONTRACT_HEADER,
  QUIZ_CONTRACT_VERSION,
  QUIZ_REQUEST_TIMEOUT_MS,
} from './quiz-request';
import {
  getQuizErrorCode,
  getQuizErrorMessage,
  readQuizJson,
} from './quiz-service-utils';
import type {
  QuizActiveAttemptResponse,
  QuizV2Attempt,
  StartQuizAttemptV2Input,
  SubmitQuizAnswerV2Input,
} from './quiz-types';
import { QuizServiceError } from './quiz-types';

export const QUIZ_TICKET_HEADER = 'X-Baci-Quiz-Ticket';

export { checkInQuizEdgeEvent } from './quiz-edge-check-in';
export {
  clearQuizEdgeSession,
  getQuizEdgeSession,
  getQuizEdgeSessionForAttempt,
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
  resolveQuizEdgeSessionForAttempt,
};

async function fetchEdgeJson<T>(
  session: QuizEdgeCheckInSession,
  path: string,
  body: Record<string, unknown>,
  schema: z.ZodType<T>,
  maxAttempts: number,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl(session.edgeBaseUrl, {
    allowUnconfiguredLegacy: session.requiresWorkerPin !== true,
  });
  if (!edgeBaseUrl)
    throw new QuizServiceError(
      'Quiz worker does not match this app configuration.',
      'QUIZ_EDGE_URL_MISMATCH',
      503
    );

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (!isUsableEdgeTicketSession(session, Date.now()))
      throw new QuizServiceError(
        'Your quiz edge session expired. Please rejoin the quiz.',
        'QUIZ_EDGE_SESSION_MISSING',
        409
      );

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, QUIZ_REQUEST_TIMEOUT_MS);

    try {
      const response = await expoFetch(`${edgeBaseUrl}${path}`, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          [QUIZ_CONTRACT_HEADER]: QUIZ_CONTRACT_VERSION,
          [QUIZ_TICKET_HEADER]: session.ticket,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = await readQuizJson(response);
      if (!response.ok) {
        const err = new QuizServiceError(
          getQuizErrorMessage(payload),
          getQuizErrorCode(payload),
          response.status
        );
        if (response.status >= 400 && response.status < 500) {
          throw err;
        }
        lastError = err;
        continue;
      }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        throw new QuizServiceError(
          'Invalid quiz edge response',
          'QUIZ_INVALID_RESPONSE',
          502
        );
      }
      return parsed.data;
    } catch (error) {
      if (
        error instanceof QuizServiceError &&
        (error.status < 500 || error.code === 'QUIZ_INVALID_RESPONSE')
      ) {
        throw error;
      }
      lastError = timedOut
        ? new QuizServiceError(
            'Quiz request timed out. Please try again.',
            'QUIZ_REQUEST_TIMEOUT',
            504
          )
        : error instanceof QuizServiceError
          ? error
          : new QuizServiceError(
              'Network request failed. Please try again.',
              'QUIZ_EDGE_NETWORK_ERROR',
              503
            );
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

export async function startQuizEdgeAttempt(
  session: QuizEdgeCheckInSession,
  input: Pick<
    StartQuizAttemptV2Input,
    | 'acceptedRulesVersion'
    | 'eventId'
    | 'integrityTier'
    | 'startRequestId'
    | 'termsAccepted'
  >
): Promise<QuizV2Attempt> {
  const { appVersion, platform } = getQuizAppMetadata();
  const { eventId, ...startFields } = input;
  const started = await runWithEdgeAttestationRetry(
    session.edgeBaseUrl,
    eventId,
    (extraHeaders) =>
      fetchEdgeJson(
        session,
        `/api/quiz/events/${encodeURIComponent(eventId)}/start`,
        { ...startFields, appVersion, platform },
        quizV2AttemptResponseSchema,
        2,
        extraHeaders
      )
  );
  await saveQuizEdgeAttemptSession(started.attemptId, session);
  return started;
}

/**
 * Submits an answer to the edge room with 1 automatic retry on transient
 * network/5xx errors. Safe to retry because `QuizRoomEngine.submitAnswer`
 * enforces `PRIMARY KEY (attempt_id, position)` and returns the already-recorded
 * state idempotently on duplicate `(attemptId, questionId)` submissions.
 */
export function submitQuizEdgeAnswer(
  session: QuizEdgeCheckInSession,
  input: Pick<
    SubmitQuizAnswerV2Input,
    'answer' | 'attemptId' | 'clientAnsweredAt' | 'questionId'
  >
): Promise<QuizV2Attempt> {
  return fetchEdgeJson(
    session,
    `/api/quiz/attempts/${encodeURIComponent(input.attemptId)}/answers`,
    {
      answer: input.answer,
      ...(input.clientAnsweredAt
        ? { clientAnsweredAt: input.clientAnsweredAt }
        : {}),
      idempotencyKey: `${input.attemptId}:${input.questionId}`,
      questionId: input.questionId,
    },
    quizV2AttemptResponseSchema,
    2
  );
}

export async function recoverQuizEdgeAttempt(
  session: QuizEdgeCheckInSession,
  eventId: string,
  expectedUserId: string
): Promise<QuizActiveAttemptResponse | null> {
  const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl(session.edgeBaseUrl, {
    allowUnconfiguredLegacy: session.requiresWorkerPin !== true,
  });
  if (
    !edgeBaseUrl ||
    session.eventId !== eventId ||
    session.expectedUserId !== expectedUserId ||
    !isUsableEdgeTicketSession(session, Date.now())
  )
    return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await expoFetch(
      `${edgeBaseUrl}/api/quiz/attempts/active?eventId=${encodeURIComponent(eventId)}`,
      {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        headers: {
          Accept: 'application/json',
          'X-Baci-Quiz-Contract': '2',
          'X-Baci-Quiz-Ticket': session.ticket,
        },
        signal: controller.signal,
      }
    );
    const payload = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!response.ok) {
      throw new QuizServiceError(
        typeof payload?.error === 'string'
          ? payload.error
          : `Edge quiz recovery failed (${response.status})`,
        typeof payload?.code === 'string' ? payload.code : 'QUIZ_EDGE_ERROR',
        response.status
      );
    }
    const parsed = quizV2ActiveAttemptResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new QuizServiceError(
        'Edge quiz room returned an invalid recovery response.',
        'QUIZ_INVALID_RESPONSE',
        502
      );
    }
    if (parsed.data.attempt) {
      await saveQuizEdgeAttemptSession(parsed.data.attempt.attemptId, session);
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof QuizServiceError) throw error;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    throw new QuizServiceError(
      isAbort
        ? 'Quiz room recovery timed out. Please try again.'
        : 'Network request failed. Please try again.',
      isAbort ? 'QUIZ_REQUEST_TIMEOUT' : 'QUIZ_EDGE_NETWORK_ERROR',
      isAbort ? 504 : 503
    );
  } finally {
    clearTimeout(timer);
  }
}
