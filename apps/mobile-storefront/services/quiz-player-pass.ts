import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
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
const storedPlayerPassSchema = z.object({
  origin: z.string(),
  rulesVersion: z.string(),
  bootstrap: quizPlayerBootstrapSchema,
});
export type PlayerPassScope = Pick<
  z.infer<typeof storedPlayerPassSchema>,
  'origin' | 'rulesVersion'
>;

export function passStorageKey(
  eventId: string,
  userId: string | undefined,
  fingerprint: string | null | undefined
) {
  return userId &&
    fingerprint &&
    /^[a-zA-Z0-9-]+$/.test(eventId) &&
    /^[a-zA-Z0-9-]+$/.test(userId) &&
    /^[0-9a-f]{64}$/i.test(fingerprint)
    ? `quiz.pass.${[eventId, userId, fingerprint].join('.')}`
    : null;
}
export async function readPlayerPass(
  key: string | null,
  scope: PlayerPassScope
): Promise<Bootstrap | null> {
  if (!key) return null;
  try {
    const data = storedPlayerPassSchema.safeParse(
      JSON.parse((await SecureStore.getItemAsync(key)) ?? 'null')
    );
    return data.success &&
      data.data.origin === scope.origin &&
      data.data.rulesVersion === scope.rulesVersion &&
      data.data.bootstrap.expiresAtMs > Date.now()
      ? data.data.bootstrap
      : null;
  } catch {
    return null;
  }
}
export async function savePlayerPass(
  key: string | null,
  scope: PlayerPassScope,
  bootstrap: Bootstrap
) {
  if (key)
    await SecureStore.setItemAsync(
      key,
      JSON.stringify({ ...scope, bootstrap })
    ).catch(() => undefined);
}
export async function admitWithPlayerPass(
  pass: Bootstrap,
  eventId: string,
  body: string,
  expectedUserId: string | undefined,
  deviceFingerprint: string | null | undefined
) {
  const { headers, userId } = await getQuizAuthHeaders();
  if (expectedUserId && expectedUserId !== userId)
    throw new QuizServiceError(
      'Your session changed',
      'quiz_session_changed',
      409
    );
  const token = await getQuizLimitedUseToken().catch(() => null);
  if (!token)
    throw new QuizServiceError(
      'Device attestation required',
      'QUIZ_ATTESTATION_REQUIRED',
      401
    );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUIZ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      pass.edgeBaseUrl.replace(/\/+$/, '') +
        '/api/quiz/events/' +
        encodeURIComponent(eventId) +
        '/check-in',
      {
        method: 'POST',
        body,
        signal: controller.signal,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'X-Baci-Quiz-Contract': '2',
          'X-Baci-Quiz-Player-Pass': pass.pass,
          'X-Baci-Quiz-Device-Fingerprint': deviceFingerprint ?? '',
          'X-Firebase-AppCheck': token,
        },
      }
    );
    const data = await readQuizJson(response);
    if (!response.ok)
      throw new QuizServiceError(
        getQuizErrorMessage(data),
        getQuizErrorCode(data),
        response.status
      );
    return quizEdgeCheckInResponseSchema.parse(data);
  } finally {
    clearTimeout(timer);
  }
}

export async function forgetPlayerPass(key: string | null) {
  if (key) await SecureStore.deleteItemAsync(key).catch(() => undefined);
}
