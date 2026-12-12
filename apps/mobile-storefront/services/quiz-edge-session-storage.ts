import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

type Scope = 'event' | 'attempt' | 'merchant';
type Stored = { expectedUserId?: string };

function key(scope: Scope, id: string, userId: string) {
  const ids = [id, userId];
  return ids.every((part) => /^[\w-]+$/.test(part))
    ? `quiz.edge.${scope}.${id}.${userId}`
    : null;
}

function legacyKey(scope: Scope, id: string, userId: string) {
  if (scope === 'event') return `@baci/quiz-edge-event:${id}:${userId}`;
  if (scope === 'attempt') return `@baci/quiz-edge-attempt:${id}`;
  return `@baci/quiz-edge-merchant-latest:${id}`;
}

async function read<T extends Stored>(
  scope: Scope,
  id: string,
  userId: string,
  parse: (raw: string) => T | undefined,
  matchesScope: (session: T) => boolean
): Promise<T | undefined> {
  const storageKey = key(scope, id, userId);
  if (!storageKey) return undefined;
  try {
    const raw = await SecureStore.getItemAsync(storageKey);
    const oldKey = legacyKey(scope, id, userId);
    const data = raw ?? (await AsyncStorage.getItem(oldKey));
    const session = data ? parse(data) : undefined;
    if (session?.expectedUserId !== userId || !matchesScope(session))
      return undefined;
    if (raw === null) {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(session), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      await AsyncStorage.removeItem(oldKey);
    }
    return session;
  } catch {
    return undefined;
  }
}

async function write(scope: Scope, id: string, session: Stored): Promise<void> {
  const storageKey =
    session.expectedUserId && key(scope, id, session.expectedUserId);
  if (storageKey)
    await SecureStore.setItemAsync(storageKey, JSON.stringify(session), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }).catch(() => undefined);
}

async function remove(
  scope: Scope,
  id: string,
  userId: string,
  matchesSession: (raw: string) => boolean
): Promise<void> {
  const storageKey = key(scope, id, userId);
  if (!storageKey) return;
  try {
    const current = await SecureStore.getItemAsync(storageKey);
    if (current && matchesSession(current))
      await SecureStore.deleteItemAsync(storageKey);
  } catch {
    // Continue cleaning up legacy storage if available.
  }
  try {
    const oldKey = legacyKey(scope, id, userId);
    const raw = await AsyncStorage.getItem(oldKey);
    if (raw && matchesSession(raw)) await AsyncStorage.removeItem(oldKey);
  } catch {
    // A malformed or unavailable legacy cache is never used as a credential.
  }
}

export const quizEdgeSessionStorage = { read, write, remove };
