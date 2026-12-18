import { QuizRoomError } from './contracts';

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface CachedJwks {
  fetchedAtMs: number;
  lastForcedRefreshAtMs: number;
  keys: Map<string, CryptoKey>;
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const JWKS_FORCED_REFRESH_COOLDOWN_MS = 30 * 1000;
const JWKS_UNKNOWN_KID_TTL_MS = 30 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5_000;
const MAX_UNKNOWN_KID_ENTRIES = 500;

const jwksCache = new Map<string, CachedJwks>();
const inFlightJwks = new Map<string, Promise<Map<string, CryptoKey>>>();
const unknownKidCache = new Map<string, number>();

export function isKnownUnknownKid(
  base: string,
  kid: string,
  nowMs: number
): boolean {
  const key = `${base}:${kid}`;
  const expiresAtMs = unknownKidCache.get(key);
  if (expiresAtMs === undefined) return false;
  if (nowMs >= expiresAtMs) {
    unknownKidCache.delete(key);
    return false;
  }
  return true;
}

export function rememberUnknownKid(
  base: string,
  kid: string,
  nowMs: number
): void {
  if (unknownKidCache.size >= MAX_UNKNOWN_KID_ENTRIES) {
    const oldest = unknownKidCache.keys().next().value;
    if (oldest !== undefined) unknownKidCache.delete(oldest);
  }
  unknownKidCache.set(`${base}:${kid}`, nowMs + JWKS_UNKNOWN_KID_TTL_MS);
}

async function importJwkKey(jwk: JwkKey): Promise<CryptoKey | null> {
  try {
    if (jwk.kty === 'RSA') {
      return await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
    }
    if (jwk.kty === 'EC' && jwk.crv === 'P-256') {
      return await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
    }
  } catch {
    return null;
  }
  return null;
}

export function loadSupabaseJwks(
  supabaseUrl: string,
  fetchImpl: typeof fetch,
  nowMs: number,
  forceRefresh = false
): Promise<Map<string, CryptoKey>> {
  const base = supabaseUrl.replace(/\/+$/, '');
  const cached = jwksCache.get(base);
  if (
    !forceRefresh &&
    cached &&
    nowMs - cached.fetchedAtMs < JWKS_CACHE_TTL_MS
  ) {
    return Promise.resolve(cached.keys);
  }
  // Always coalesce concurrent JWKS refreshes (including forced unknown-kid refreshes).
  const existing = inFlightJwks.get(base);
  if (existing) return existing;

  // Rate-limit forced refreshes so unknown-kid floods cannot amplify upstream calls,
  // while permitting the first forced refresh immediately after a normal cache fill.
  if (
    forceRefresh &&
    cached &&
    cached.lastForcedRefreshAtMs > 0 &&
    nowMs - cached.lastForcedRefreshAtMs < JWKS_FORCED_REFRESH_COOLDOWN_MS
  ) {
    return Promise.resolve(cached.keys);
  }

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), JWKS_FETCH_TIMEOUT_MS);
    let body: { keys?: JwkKey[] };
    try {
      let res: Response;
      try {
        res = await fetchImpl(`${base}/auth/v1/.well-known/jwks.json`, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } catch {
        throw new QuizRoomError(
          'QUIZ_JWKS_UNAVAILABLE',
          'Supabase JWKS network fetch failed',
          503
        );
      }
      if (!res.ok) {
        throw new QuizRoomError(
          'QUIZ_JWKS_UNAVAILABLE',
          `Supabase JWKS fetch failed (${res.status})`,
          503
        );
      }
      try {
        body = (await res.json()) as { keys?: JwkKey[] };
      } catch {
        throw new QuizRoomError(
          'QUIZ_JWKS_UNAVAILABLE',
          'Supabase JWKS response was not valid JSON',
          503
        );
      }
    } finally {
      clearTimeout(timer);
    }
    const keyMap = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
      if (!jwk.kid) continue;
      const imported = await importJwkKey(jwk);
      if (imported) keyMap.set(jwk.kid, imported);
    }
    jwksCache.set(base, {
      fetchedAtMs: nowMs,
      lastForcedRefreshAtMs: forceRefresh
        ? nowMs
        : (cached?.lastForcedRefreshAtMs ?? 0),
      keys: keyMap,
    });
    return keyMap;
  })().finally(() => {
    inFlightJwks.delete(base);
  });

  inFlightJwks.set(base, promise);
  return promise;
}

export function clearSupabaseJwksCacheForTests(): void {
  jwksCache.clear();
  inFlightJwks.clear();
  unknownKidCache.clear();
}
