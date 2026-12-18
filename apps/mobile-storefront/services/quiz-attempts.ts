import { QUIZ_FREE_ENTRY_MODE } from '@baci/shared/constants';
import * as Crypto from 'expo-crypto';
import { quizV2AttemptResponseSchema } from '@/schemas/quiz-schemas';
import {
  getQuizAppMetadata,
  requestQuizV2,
  startQuizAttempt,
  submitQuizAnswer,
} from './quiz';
import {
  resolveQuizEdgeSessionForAttempt,
  submitQuizEdgeAnswer,
} from './quiz-edge-transport';
import type {
  QuizV2Attempt,
  StartQuizAttemptV2Input,
  SubmitQuizAnswerV2Input,
} from './quiz-types';
import { QuizServiceError } from './quiz-types';

import { runWithLegacyQuizAppAttestation } from './run-with-legacy-quiz-app-attestation';
import { startQuizEdgeAttemptV2 } from './start-quiz-edge-attempt-v2';

export type {
  QuizAttempt,
  QuizResult,
  StartQuizAttemptInput,
  SubmitQuizAnswerInput,
} from './quiz-types';
export { startQuizAttempt, submitQuizAnswer };

export function createQuizStartRequestId(): string {
  return Crypto.randomUUID();
}

export async function startQuizAttemptV2(
  input: StartQuizAttemptV2Input
): Promise<QuizV2Attempt> {
  const {
    acceptedRulesVersion,
    backendMode,
    baseUrl,
    deviceFingerprint,
    eventId,
    expectedUserId,
    integrityTier,
    mode,
    startRequestId,
    termsAccepted,
  } = input;
  if (backendMode === 'edge_rooms') return startQuizEdgeAttemptV2(input);
  if (mode === 'live' && !deviceFingerprint) {
    throw new QuizServiceError(
      'This app needs a device identity before a live quiz can start.',
      'QUIZ_DEVICE_REQUIRED',
      409
    );
  }
  const { appVersion, platform } = getQuizAppMetadata();
  const body = JSON.stringify({
    acceptedRulesVersion,
    appVersion,
    entryMode: QUIZ_FREE_ENTRY_MODE,
    eventId,
    expectedUserId,
    integrityTier,
    platform,
    startRequestId,
    termsAccepted,
  });
  return await runWithLegacyQuizAppAttestation(input, (headers) =>
    requestQuizV2(
      '/api/quiz/attempts/start',
      { method: 'POST', headers: headers ?? undefined, body },
      quizV2AttemptResponseSchema,
      { baseUrl, deviceFingerprint, expectedUserId }
    )
  );
}

export async function submitQuizAnswerV2({
  answer,
  attemptId,
  backendMode,
  baseUrl,
  clientAnsweredAt,
  expectedUserId,
  questionId,
}: SubmitQuizAnswerV2Input): Promise<QuizV2Attempt> {
  const edgeSession = await resolveQuizEdgeSessionForAttempt(
    attemptId,
    expectedUserId
  );
  if (edgeSession) {
    return submitQuizEdgeAnswer(edgeSession, {
      answer,
      attemptId,
      clientAnsweredAt,
      questionId,
    });
  }
  if (backendMode === 'edge_rooms') {
    throw new QuizServiceError(
      'Your quiz edge session expired. Please rejoin the quiz.',
      'QUIZ_EDGE_SESSION_MISSING',
      409
    );
  }
  return requestQuizV2(
    `/api/quiz/attempts/${encodeURIComponent(attemptId)}/answers`,
    {
      body: JSON.stringify({
        answer,
        ...(clientAnsweredAt ? { clientAnsweredAt } : {}),
        questionId,
      }),
      method: 'POST',
    },
    quizV2AttemptResponseSchema,
    { baseUrl, expectedUserId }
  );
}
