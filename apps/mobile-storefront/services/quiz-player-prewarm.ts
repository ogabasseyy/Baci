import { randomUUID } from 'expo-crypto';
import { z } from 'zod';
import { getQuizDeviceFingerprint } from '@/lib/get-quiz-device-fingerprint';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
import {
  passStorageKey,
  readPlayerPass,
  savePlayerPass,
} from './quiz-player-pass';
import { getQuizAppMetadata, requestQuizV2 } from './quiz-request';

const warming = new Map<string, Promise<void>>();
export function prewarmQuizPlayerPass(
  eventId: string,
  userId: string,
  rulesVersion: string
) {
  const key = JSON.stringify([eventId, userId]);
  const pending = warming.get(key);
  if (pending) return pending;
  const job = (async () => {
    const deviceFingerprint = await getQuizDeviceFingerprint();
    const storage = passStorageKey(eventId, userId, deviceFingerprint);
    if (!storage || (await readPlayerPass(storage))) return;
    const headers = await getQuizAttestationHeaders(eventId, {
      expectedUserId: userId,
    });
    if (!headers) return;
    const data = await requestQuizV2(
      `/api/quiz/events/${encodeURIComponent(eventId)}/player-pass`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...getQuizAppMetadata(),
          acceptedRulesVersion: rulesVersion,
          expectedUserId: userId,
          termsAccepted: false,
          checkInRequestId: randomUUID(),
        }),
      },
      z.union([
        quizPlayerBootstrapSchema,
        z.object({ enabled: z.literal(false) }),
      ]),
      { deviceFingerprint, expectedUserId: userId }
    );
    if ('pass' in data) await savePlayerPass(storage, data);
  })()
    .catch(() => undefined)
    .finally(() => warming.delete(key));
  warming.set(key, job);
  return job;
}
