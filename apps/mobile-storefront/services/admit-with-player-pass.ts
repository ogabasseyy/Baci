import { fetch as expoFetch } from 'expo/fetch';
import type { z } from 'zod';
import type { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
import { getConfiguredQuizEdgeBaseUrl } from './get-configured-quiz-edge-base-url';
import { getQuizLimitedUseToken } from './quiz-app-attestation';
import { getQuizAuthHeaders } from './quiz-auth-headers';
import { quizEdgeCheckInResponseSchema } from './quiz-edge-session';
import { QUIZ_REQUEST_TIMEOUT_MS } from './quiz-request';
import {
  getQuizErrorCode,
  getQuizErrorMessage,
  readQuizJson,
} from './quiz-service-utils';
import { QuizServiceError } from './quiz-types';

type Bootstrap = z.infer<typeof quizPlayerBootstrapSchema>;

export async function admitWithPlayerPass(
  pass: Bootstrap,
  eventId: string,
  body: string,
  expectedUserId: string | undefined,
  deviceFingerprint: string | null | undefined
) {
  const edgeBaseUrl = getConfiguredQuizEdgeBaseUrl(pass.edgeBaseUrl);
  if (!edgeBaseUrl)
    throw new QuizServiceError(
      'Quiz check-in endpoint does not match this app configuration.',
      'QUIZ_EDGE_URL_MISMATCH',
      503
    );
  const { headers, userId } = await getQuizAuthHeaders();
  if (expectedUserId && expectedUserId !== userId)
    throw new QuizServiceError(
      'Your session changed',
      'quiz_session_changed',
      409
    );
  if (!deviceFingerprint)
    throw new QuizServiceError(
      'This app needs a device identity before a live quiz can start.',
      'QUIZ_DEVICE_REQUIRED',
      409
    );
  const token = await getQuizLimitedUseToken().catch(() => {
    throw new QuizServiceError(
      'Device attestation is temporarily unavailable.',
      'QUIZ_ATTESTATION_UNAVAILABLE',
      503
    );
  });
  if (!token)
    throw new QuizServiceError(
      'Device attestation required',
      'QUIZ_ATTESTATION_REQUIRED',
      401
    );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await expoFetch(
      edgeBaseUrl +
        '/api/quiz/events/' +
        encodeURIComponent(eventId) +
        '/check-in',
      {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        body,
        signal: controller.signal,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'X-Baci-Quiz-Contract': '2',
          'X-Baci-Quiz-Player-Pass': pass.pass,
          'X-Baci-Quiz-Device-Fingerprint': deviceFingerprint,
          'X-Firebase-AppCheck': token,
        },
      }
    ).catch(() => {
      throw new QuizServiceError(
        'Unable to reach quiz check-in.',
        'QUIZ_EDGE_TRANSPORT_FAILED',
        503
      );
    });
    const data = await readQuizJson(response);
    if (!response.ok) {
      const code = getQuizErrorCode(data);
      const unavailable =
        (response.status === 404 && code === 'NOT_FOUND') ||
        (response.status >= 500 && code === 'QUIZ_INTERNAL_ERROR') ||
        (code === 'QUIZ_REQUEST_FAILED' &&
          (response.status >= 500 ||
            [404, 405, 410].includes(response.status)));
      throw new QuizServiceError(
        getQuizErrorMessage(data),
        unavailable ? 'QUIZ_EDGE_TRANSPORT_FAILED' : code,
        response.status
      );
    }
    const admitted = quizEdgeCheckInResponseSchema.safeParse(data);
    if (!admitted.success)
      throw new QuizServiceError(
        'Unexpected quiz check-in response.',
        'QUIZ_EDGE_TRANSPORT_FAILED',
        502
      );
    return admitted.data;
  } finally {
    clearTimeout(timer);
  }
}
