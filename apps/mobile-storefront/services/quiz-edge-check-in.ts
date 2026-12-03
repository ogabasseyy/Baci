import { z } from 'zod';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
import {
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
  saveQuizEdgeSession,
} from './quiz-edge-session';
import {
  admitWithPlayerPass,
  forgetPlayerPass,
  passStorageKey,
  readPlayerPass,
  savePlayerPass,
} from './quiz-player-pass';
import { readWarmingQuizPlayerPass } from './quiz-player-prewarm';
import {
  getQuizApiBaseUrl,
  getQuizAppMetadata,
  requestQuizV2,
} from './quiz-request';
import { QuizServiceError, type StartQuizAttemptV2Input } from './quiz-types';
export function checkInQuizEdgeEvent(
  input: StartQuizAttemptV2Input & { checkInRequestId: string }
): Promise<QuizEdgeCheckInSession> {
  return checkInWithCachedPass(input, true);
}

async function checkInWithCachedPass(
  input: StartQuizAttemptV2Input & { checkInRequestId: string },
  useCache: boolean
): Promise<QuizEdgeCheckInSession> {
  if (input.mode === 'live' && !input.deviceFingerprint) {
    throw new QuizServiceError(
      'This app needs a device identity before a live quiz can start.',
      'QUIZ_DEVICE_REQUIRED',
      409
    );
  }
  const { appVersion, platform } = getQuizAppMetadata();
  const key = passStorageKey(
    input.eventId,
    input.expectedUserId,
    input.deviceFingerprint
  );
  const usePlayerPass =
    input.mode === 'live' &&
    process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED === 'true';
  const baseUrl = getQuizApiBaseUrl(input.baseUrl);
  const scope = usePlayerPass
    ? {
        origin: baseUrl,
        rulesVersion: input.acceptedRulesVersion,
      }
    : null;
  const cached =
    scope && useCache
      ? ((await readWarmingQuizPlayerPass(
          input.eventId,
          input.expectedUserId,
          input.deviceFingerprint,
          scope
        )) ?? (await readPlayerPass(key, scope)))
      : null;
  const body = JSON.stringify({
    acceptedRulesVersion: input.acceptedRulesVersion,
    appVersion,
    checkInRequestId: input.checkInRequestId,
    expectedUserId: input.expectedUserId,
    integrityTier: input.integrityTier,
    platform,
    termsAccepted: input.termsAccepted,
  });
  let bootstrap = cached;
  if (!bootstrap) {
    const attestation =
      input.mode === 'live'
        ? await getQuizAttestationHeaders(input.eventId, {
            baseUrl,
            expectedUserId: input.expectedUserId,
          })
        : null;
    const origin = await requestQuizV2(
      `/api/quiz/events/${encodeURIComponent(input.eventId)}/check-in`,
      {
        method: 'POST',
        headers: {
          ...attestation,
          ...(usePlayerPass ? { 'X-Baci-Quiz-Pass-Version': 'bqp1' } : {}),
        },
        body,
      },
      z.union([quizEdgeCheckInResponseSchema, quizPlayerBootstrapSchema]),
      {
        baseUrl,
        deviceFingerprint: input.deviceFingerprint,
        expectedUserId: input.expectedUserId,
      }
    );
    if ('ticket' in origin) {
      const session = {
        ...origin,
        apiOrigin: baseUrl,
        edgeBaseUrl: origin.edgeBaseUrl.replace(/\/$/, ''),
        expectedUserId: input.expectedUserId,
      };
      saveQuizEdgeSession(input.eventId, session);
      return session;
    }
    bootstrap = origin;
    if (scope) await savePlayerPass(key, scope, bootstrap);
  }
  let admitted: z.infer<typeof quizEdgeCheckInResponseSchema>;
  try {
    admitted = await admitWithPlayerPass(
      bootstrap,
      input.eventId,
      body,
      input.expectedUserId,
      input.deviceFingerprint
    );
  } catch (error) {
    if (
      cached &&
      error instanceof QuizServiceError &&
      error.code === 'QUIZ_PASS_INVALID'
    ) {
      await forgetPlayerPass(key);
      return checkInWithCachedPass(input, false);
    }
    throw error;
  }
  const session: QuizEdgeCheckInSession = {
    ...admitted,
    apiOrigin: baseUrl,
    edgeBaseUrl: admitted.edgeBaseUrl.replace(/\/$/, ''),
    expectedUserId: input.expectedUserId,
  };
  saveQuizEdgeSession(input.eventId, session);
  return session;
}
