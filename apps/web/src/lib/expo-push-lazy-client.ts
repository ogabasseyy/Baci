import Expo, { type ExpoPushMessage } from 'expo-server-sdk';
import { sendExpoPushOnce } from './expo-push-single-attempt';

type SingleAttemptSender = (messages: ExpoPushMessage[]) => Promise<unknown[]>;
const senders = new WeakMap<Expo, SingleAttemptSender>();

/** Return the fixed-destination sender, never the credential itself. */
export function getExpoSingleAttemptSender(
  expo: Expo
): SingleAttemptSender | undefined {
  return senders.get(expo);
}

/**
 * Lazy Expo client factory (avoids a module-level constructor for
 * testability). The access-token accessor is injected so this module never
 * imports the credential-bearing environment module itself.
 */
export function createLazyExpoGetter(
  getAccessToken: () => string | undefined
): () => Expo {
  let expo: Expo | null = null;
  return () => {
    if (!expo) {
      const accessToken = getAccessToken();
      if (!accessToken) {
        console.warn(
          '[expo-push] EXPO_ACCESS_TOKEN is not set — push notifications may fail or be rate-limited'
        );
      }
      expo = new Expo({ accessToken });
      senders.set(expo, (messages) => sendExpoPushOnce(messages, accessToken));
    }
    return expo;
  };
}
