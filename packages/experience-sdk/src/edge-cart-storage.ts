export const EDGE_CART_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const EDGE_CART_CREDENTIAL_HEADER = 'x-baci-client-credential';

const SESSION_KEY_PREFIX = 'baci:edge-cart:v1:';
const CREDENTIAL_STORAGE_KEY = 'baci:edge-client-credential:v1';
const MERCHANT_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredEdgeCartSession {
  token: string;
  scope: 'bootstrap' | 'session';
  cartId: string | null;
  version: number;
  currency: string;
  expiresAt: number;
  updatedAt: number;
}

const memoryFallbackStore = new Map<string, string>();
const degradedStorages = new WeakSet<StorageLike>();

const memoryStorageAdapter: StorageLike = {
  getItem: (key) => memoryFallbackStore.get(key) ?? null,
  setItem: (key, value) => {
    memoryFallbackStore.set(key, value);
  },
  removeItem: (key) => {
    memoryFallbackStore.delete(key);
  },
};

function resolveEffectiveStorage(provided?: StorageLike): StorageLike {
  if (provided) {
    return degradedStorages.has(provided) ? memoryStorageAdapter : provided;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return degradedStorages.has(window.localStorage)
        ? memoryStorageAdapter
        : window.localStorage;
    }
  } catch {
    return memoryStorageAdapter;
  }
  return memoryStorageAdapter;
}

function readFromStorage(key: string, provided?: StorageLike): string | null {
  const target = resolveEffectiveStorage(provided);
  try {
    const val = target.getItem(key);
    if (val !== null) return val;
  } catch {
    if (target !== memoryStorageAdapter) degradedStorages.add(target);
  }
  return memoryFallbackStore.get(key) ?? null;
}

function writeToStorage(
  key: string,
  value: string,
  provided?: StorageLike
): void {
  const target = resolveEffectiveStorage(provided);
  try {
    target.setItem(key, value);
    if (target !== memoryStorageAdapter) memoryFallbackStore.delete(key);
  } catch {
    if (target !== memoryStorageAdapter) degradedStorages.add(target);
    memoryFallbackStore.set(key, value);
  }
}

function removeFromStorage(key: string, provided?: StorageLike): void {
  const target = resolveEffectiveStorage(provided);
  try {
    target.removeItem(key);
  } catch {
    if (target !== memoryStorageAdapter) degradedStorages.add(target);
  }
  memoryFallbackStore.delete(key);
}

export function normalizeMerchantSlug(merchantSlug: string): string {
  const normalized = merchantSlug.trim().toLowerCase();
  if (!MERCHANT_SLUG_RE.test(normalized)) {
    throw new Error(`Invalid merchantSlug: "${merchantSlug}"`);
  }
  return normalized;
}

function sessionStorageKey(merchantSlug: string): string {
  return `${SESSION_KEY_PREFIX}${normalizeMerchantSlug(merchantSlug)}`;
}

export function isValidEdgeCartProofToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    token.startsWith('cp1.') &&
    token.length >= 8 &&
    token.length <= 4096 &&
    !/\s/.test(token)
  );
}

export function generateEdgeUuid(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getOrCreateEdgeClientCredential(storage?: StorageLike): string {
  const existing = readFromStorage(CREDENTIAL_STORAGE_KEY, storage)?.trim();
  if (existing && UUID_V4_RE.test(existing)) {
    return existing.toLowerCase();
  }
  const fresh = generateEdgeUuid();
  writeToStorage(CREDENTIAL_STORAGE_KEY, fresh, storage);
  return fresh;
}

export function readEdgeCartSession(
  merchantSlug: string,
  now: number = Date.now(),
  storage?: StorageLike
): StoredEdgeCartSession | null {
  const key = sessionStorageKey(merchantSlug);
  const raw = readFromStorage(key, storage);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredEdgeCartSession>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !isValidEdgeCartProofToken(parsed.token) ||
      (parsed.scope !== 'bootstrap' && parsed.scope !== 'session') ||
      (parsed.cartId !== null && typeof parsed.cartId !== 'string') ||
      typeof parsed.version !== 'number' ||
      !Number.isSafeInteger(parsed.version) ||
      parsed.version < 0 ||
      typeof parsed.currency !== 'string' ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= now
    ) {
      removeFromStorage(key, storage);
      return null;
    }
    return {
      token: parsed.token,
      scope: parsed.scope,
      cartId: parsed.cartId,
      version: parsed.version,
      currency: parsed.currency,
      expiresAt: parsed.expiresAt,
      updatedAt:
        typeof parsed.updatedAt === 'number' &&
        Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : now,
    };
  } catch {
    removeFromStorage(key, storage);
    return null;
  }
}

export function writeEdgeCartSession(
  merchantSlug: string,
  input: {
    token: string;
    scope: 'bootstrap' | 'session';
    cartId: string | null;
    version: number;
    currency: string;
    serverExpiresAt?: string | null;
  },
  now: number = Date.now(),
  storage?: StorageLike
): StoredEdgeCartSession {
  if (!isValidEdgeCartProofToken(input.token)) {
    throw new Error('Invalid cart session proof token');
  }
  const rollingDeadline = now + EDGE_CART_SESSION_TTL_MS;
  const parsedServerExpiry = input.serverExpiresAt
    ? Date.parse(input.serverExpiresAt)
    : Number.NaN;
  const expiresAt = Number.isFinite(parsedServerExpiry)
    ? Math.min(rollingDeadline, parsedServerExpiry)
    : rollingDeadline;
  const record: StoredEdgeCartSession = {
    token: input.token,
    scope: input.scope,
    cartId: input.cartId,
    version: input.version,
    currency: input.currency,
    expiresAt,
    updatedAt: now,
  };
  writeToStorage(
    sessionStorageKey(merchantSlug),
    JSON.stringify(record),
    storage
  );
  return record;
}

export function clearEdgeCartSession(
  merchantSlug: string,
  storage?: StorageLike
): void {
  removeFromStorage(sessionStorageKey(merchantSlug), storage);
}
