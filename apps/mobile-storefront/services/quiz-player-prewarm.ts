import { randomUUID } from 'expo-crypto';
import { z } from 'zod';
import { getQuizDeviceFingerprint } from '@/lib/get-quiz-device-fingerprint';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
import {
  type PlayerPassScope,
  passStorageKey,
  readPlayerPass,
  savePlayerPass,
} from './quiz-player-pass';
import {
  getQuizApiBaseUrl,
  getQuizAppMetadata,
  requestQuizV2,
} from './quiz-request';

type Bootstrap = z.infer<typeof quizPlayerBootstrapSchema>;
const warming = new Map<
  string,
  {
    deviceFingerprint: ReturnType<typeof getQuizDeviceFingerprint>;
    pass: Promise<Bootstrap | null>;
  }
>();

function prewarmKey(eventId: string, userId: string, scope: PlayerPassScope) {
  return JSON.stringify([scope.origin, eventId, userId, scope.rulesVersion]);
}

export async function readWarmingQuizPlayerPass(
  eventId: string,
  userId: string | undefined,
  fingerprint: string | null | undefined,
  scope: PlayerPassScope
) {
  if (!userId || !fingerprint || !warming.size) return null;
  const pending = warming.get(prewarmKey(eventId, userId, scope));
  if (!pending || (await pending.deviceFingerprint) !== fingerprint)
    return null;
  return pending.pass;
}

export function prewarmQuizPlayerPass(
  eventId: string,
  userId: string,
  rulesVersion: string
) {
  const scope = { origin: getQuizApiBaseUrl(), rulesVersion };
  const key = prewarmKey(eventId, userId, scope);
  const pending = warming.get(key);
  if (pending) return pending.pass;
  const deviceFingerprint = getQuizDeviceFingerprint().catch(() => null);
  const job = (async () => {
    const fingerprint = await deviceFingerprint;
    const storage = passStorageKey(eventId, userId, fingerprint);
    if (!storage) return null;
    const cached = await readPlayerPass(storage, scope);
    if (cached) return cached;
    const headers = await getQuizAttestationHeaders(eventId, {
      baseUrl: scope.origin,
      expectedUserId: userId,
    });
    if (!headers) return null;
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
      {
        baseUrl: scope.origin,
        deviceFingerprint: fingerprint,
        expectedUserId: userId,
      }
    );
    if (!('pass' in data)) return null;
    await savePlayerPass(storage, scope, data);
    return data;
  })()
    .catch(() => null)
    .finally(() => warming.delete(key));
  warming.set(key, { deviceFingerprint, pass: job });
  return job;
}
