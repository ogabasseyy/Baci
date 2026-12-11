import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { quizPlayerBootstrapSchema } from '@/schemas/quiz-player-pass';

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

function passStorageKey(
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
async function readPlayerPass(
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
async function savePlayerPass(
  key: string | null,
  scope: PlayerPassScope,
  bootstrap: Bootstrap
) {
  if (key)
    await SecureStore.setItemAsync(
      key,
      JSON.stringify({ ...scope, bootstrap }),
      { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    ).catch(() => undefined);
}
async function forgetPlayerPass(key: string | null) {
  if (key) await SecureStore.deleteItemAsync(key).catch(() => undefined);
}

export const quizPlayerPassStore = {
  passStorageKey,
  readPlayerPass,
  savePlayerPass,
  forgetPlayerPass,
};
