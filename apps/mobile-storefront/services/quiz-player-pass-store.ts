import AsyncStorage from '@react-native-async-storage/async-storage';

const PLAYER_PASS_PREFIX = '@baci/quiz-player-pass:';
const LAST_MERCHANT_PREFIX = '@baci/quiz-player-pass-merchant:';
const EVENT_MERCHANT_PREFIX = '@baci/quiz-event-merchant:';
const B64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const memoryPasses = new Map<string, string>();
const lastMerchantByUser = new Map<string, string>();
const eventMerchantByEvent = new Map<string, string>();

function passStorageKey(userId: string, merchantId: string): string {
  return `${userId}:${merchantId}`;
}

export function resetEventMerchantCacheForTests(): void {
  eventMerchantByEvent.clear();
}

export function rememberEventMerchant(
  eventId: string,
  merchantId: string
): void {
  if (!eventId || !merchantId) return;
  eventMerchantByEvent.set(eventId, merchantId);
  AsyncStorage.setItem(`${EVENT_MERCHANT_PREFIX}${eventId}`, merchantId).catch(
    () => undefined
  );
}

export async function resolveCachedEventMerchant(
  eventId: string
): Promise<string | undefined> {
  const mem = eventMerchantByEvent.get(eventId);
  if (mem) return mem;
  try {
    const stored = await AsyncStorage.getItem(
      `${EVENT_MERCHANT_PREFIX}${eventId}`
    );
    if (stored) {
      eventMerchantByEvent.set(eventId, stored);
      return stored;
    }
  } catch {
    // Fall back to last merchant lookup.
  }
  return undefined;
}

export function saveQuizPlayerPass(
  userId: string,
  pass: string,
  merchantId = 'default',
  eventId?: string
): void {
  if (!userId || !pass.startsWith('bqp1.')) return;
  const key = passStorageKey(userId, merchantId);
  memoryPasses.set(key, pass);
  lastMerchantByUser.set(userId, merchantId);
  if (eventId) rememberEventMerchant(eventId, merchantId);
  AsyncStorage.setItem(`${PLAYER_PASS_PREFIX}${key}`, pass).catch(
    () => undefined
  );
  AsyncStorage.setItem(`${LAST_MERCHANT_PREFIX}${userId}`, merchantId).catch(
    () => undefined
  );
}

export async function getCachedQuizPlayerPass(
  userId: string,
  merchantId?: string
): Promise<{ pass: string; merchantId: string } | null> {
  if (!userId) return null;
  let resolvedMerchant = merchantId ?? lastMerchantByUser.get(userId);
  if (!resolvedMerchant) {
    try {
      const storedMerchant = await AsyncStorage.getItem(
        `${LAST_MERCHANT_PREFIX}${userId}`
      );
      if (storedMerchant) {
        resolvedMerchant = storedMerchant;
        lastMerchantByUser.set(userId, storedMerchant);
      }
    } catch {
      // Storage read failure falls back cleanly to origin check-in.
    }
  }
  const targetMerchant = resolvedMerchant ?? 'default';
  const key = passStorageKey(userId, targetMerchant);
  const cached = memoryPasses.get(key);
  if (cached) return { pass: cached, merchantId: targetMerchant };
  try {
    const stored = await AsyncStorage.getItem(`${PLAYER_PASS_PREFIX}${key}`);
    if (stored?.startsWith('bqp1.')) {
      memoryPasses.set(key, stored);
      return { pass: stored, merchantId: targetMerchant };
    }
  } catch {
    // Storage read failure falls back cleanly to origin check-in.
  }
  return null;
}

export function clearQuizPlayerPass(userId: string, merchantId?: string): void {
  if (!userId) return;
  if (merchantId) {
    const key = passStorageKey(userId, merchantId);
    memoryPasses.delete(key);
    AsyncStorage.removeItem(`${PLAYER_PASS_PREFIX}${key}`).catch(
      () => undefined
    );
    if (lastMerchantByUser.get(userId) === merchantId) {
      const prefix = `${userId}:`;
      let nextMerchant: string | undefined;
      for (const k of memoryPasses.keys()) {
        if (k.startsWith(prefix)) {
          nextMerchant = k.slice(prefix.length);
          break;
        }
      }
      if (nextMerchant) {
        lastMerchantByUser.set(userId, nextMerchant);
        AsyncStorage.setItem(
          `${LAST_MERCHANT_PREFIX}${userId}`,
          nextMerchant
        ).catch(() => undefined);
      } else {
        lastMerchantByUser.delete(userId);
        AsyncStorage.removeItem(`${LAST_MERCHANT_PREFIX}${userId}`).catch(
          () => undefined
        );
      }
    }
    return;
  }
  const prefix = `${userId}:`;
  for (const key of memoryPasses.keys()) {
    if (key.startsWith(prefix)) {
      memoryPasses.delete(key);
      AsyncStorage.removeItem(`${PLAYER_PASS_PREFIX}${key}`).catch(
        () => undefined
      );
    }
  }
  lastMerchantByUser.delete(userId);
  AsyncStorage.removeItem(`${LAST_MERCHANT_PREFIX}${userId}`).catch(
    () => undefined
  );
}

function decodeBase64UrlUtf8(seg: string): string | null {
  const b64 = seg.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (b64.length % 4 === 1) return null;
  const bytes: number[] = [];
  for (let i = 0; i < b64.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(b64[i] ?? '');
    const c1 = B64_ALPHABET.indexOf(b64[i + 1] ?? '');
    const c2 = i + 2 < b64.length ? B64_ALPHABET.indexOf(b64[i + 2] ?? '') : -2;
    const c3 = i + 3 < b64.length ? B64_ALPHABET.indexOf(b64[i + 3] ?? '') : -2;
    if (c0 < 0 || c1 < 0 || c2 === -1 || c3 === -1) return null;
    const bits =
      (c0 << 18) | (c1 << 12) | ((c2 > 0 ? c2 : 0) << 6) | (c3 > 0 ? c3 : 0);
    bytes.push((bits >> 16) & 0xff);
    if (c2 >= 0) bytes.push((bits >> 8) & 0xff);
    if (c3 >= 0) bytes.push(bits & 0xff);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Fail-closed local expiry check so expired/malformed passes refresh from origin. */
export function isPassExpiredLocally(pass: string, nowMs: number): boolean {
  const raw = decodeBase64UrlUtf8(pass.split('.')[1] ?? '');
  if (!raw) return true;
  try {
    const { expiresAtMs } = JSON.parse(raw) as { expiresAtMs?: unknown };
    return (
      typeof expiresAtMs !== 'number' ||
      !Number.isFinite(expiresAtMs) ||
      nowMs >= expiresAtMs
    );
  } catch {
    return true;
  }
}
