import { z } from 'zod';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
import { admitWithPlayerPass } from './admit-with-player-pass';
import { getConfiguredQuizEdgeBaseUrl } from './get-configured-quiz-edge-base-url';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
import {
  type QuizEdgeCheckInSession,
  quizEdgeCheckInResponseSchema,
  saveQuizEdgeSession,
} from './quiz-edge-session';
import { quizPlayerPassStore } from './quiz-player-pass';
import { quizPlayerPrewarm } from './quiz-player-prewarm';
import {
  getQuizApiBaseUrl,
  getQuizAppMetadata,
  requestQuizV2,
} from './quiz-request';
import { QuizServiceError, type StartQuizAttemptV2Input } from './quiz-types';
import { runWithLegacyQuizAppAttestation } from './run-with-legacy-quiz-app-attestation';
export function checkInQuizEdgeEvent(
  input: StartQuizAttemptV2Input & { checkInRequestId: string },
  options?: { refreshPlayerPass?: boolean }
): Promise<QuizEdgeCheckInSession> {
  return checkInWithCachedPass(input, options?.refreshPlayerPass !== true);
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
  const key = quizPlayerPassStore.passStorageKey(
    input.eventId,
    input.expectedUserId,
    input.deviceFingerprint
  );
  const usePlayerPass =
    input.mode === 'live' && input.edgeAdmissionEnabled === true;
  if (
    usePlayerPass &&
    process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED !== 'true'
  )
    throw new QuizServiceError(
      'Quiz check-in is temporarily paused.',
      'QUIZ_EDGE_ADMISSION_DISABLED',
      503
    );
  const baseUrl = getQuizApiBaseUrl(input.baseUrl);
  const scope = usePlayerPass
    ? {
        origin: baseUrl,
        rulesVersion: input.acceptedRulesVersion,
      }
    : null;
  const cached =
    scope && useCache
      ? ((await quizPlayerPrewarm.readWarmingQuizPlayerPass(
          input.eventId,
          input.expectedUserId,
          input.deviceFingerprint,
          scope
        )) ?? (await quizPlayerPassStore.readPlayerPass(key, scope)))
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
    const attest = () =>
      getQuizAttestationHeaders(input.eventId, {
        baseUrl,
        expectedUserId: input.expectedUserId,
      });
    const requestOrigin = (attestation: Awaited<ReturnType<typeof attest>>) =>
      requestQuizV2(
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
    const requestPlayerPass = async () => {
      const headers = await attest();
      if (!headers)
        throw new QuizServiceError(
          'Device attestation required',
          'QUIZ_ATTESTATION_REQUIRED',
          401
        );
      return requestOrigin(headers);
    };
    const origin = await (usePlayerPass
      ? requestPlayerPass()
      : runWithLegacyQuizAppAttestation({ ...input, baseUrl }, requestOrigin)
    ).catch((error) => {
      if (
        !usePlayerPass &&
        error instanceof QuizServiceError &&
        error.code === 'QUIZ_EDGE_CHECK_IN_REQUIRED'
      )
        return null;
      throw error;
    });
    if (!origin)
      return checkInWithCachedPass(
        { ...input, edgeAdmissionEnabled: true },
        useCache
      );
    if ('ticket' in origin) {
      const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl(origin.edgeBaseUrl, {
        allowUnconfiguredLegacy: !usePlayerPass,
      });
      if (edgeBaseUrl === null)
        throw new QuizServiceError(
          'Quiz check-in endpoint does not match this app configuration.',
          'QUIZ_EDGE_URL_MISMATCH',
          503
        );
      const session = {
        ...origin,
        apiOrigin: baseUrl,
        edgeBaseUrl,
        ...(usePlayerPass ? { requiresWorkerPin: true as const } : {}),
        expectedUserId: input.expectedUserId,
      };
      saveQuizEdgeSession(input.eventId, session);
      return session;
    }
    if (!scope)
      throw new QuizServiceError(
        'Unexpected quiz check-in response.',
        'QUIZ_INVALID_RESPONSE',
        502
      );
    bootstrap = origin;
    await quizPlayerPassStore.savePlayerPass(key, scope, bootstrap);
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
    if (error instanceof QuizServiceError) {
      if (
        error.code === 'QUIZ_EDGE_TRANSPORT_FAILED' ||
        error.code === 'QUIZ_EDGE_URL_MISMATCH'
      ) {
        // The Worker may have received the request. Refresh only on the next check-in.
        await quizPlayerPassStore.forgetPlayerPass(key);
      } else if (cached && error.code === 'QUIZ_PASS_INVALID') {
        await quizPlayerPassStore.forgetPlayerPass(key);
        return checkInWithCachedPass(input, false);
      }
    }
    throw error;
  }
  const session: QuizEdgeCheckInSession = {
    ...admitted,
    apiOrigin: baseUrl,
    edgeBaseUrl: bootstrap.edgeBaseUrl.replace(/\/+$/, ''),
    requiresWorkerPin: true,
    expectedUserId: input.expectedUserId,
  };
  saveQuizEdgeSession(input.eventId, session);
  return session;
}
