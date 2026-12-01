import { QuizRoomError } from './contracts';
import { base64UrlDecodeString } from './crypto';

export interface VerifiedSupabaseJwt {
  userId: string;
  email?: string;
  role?: string;
  expiresAtMs: number;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface CachedJwks {
  fetchedAtMs: number;
  keys: Map<string, CryptoKey>;
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const jwksCache = new Map<string, CachedJwks>();
const inFlightJwks = new Map<string, Promise<Map<string, CryptoKey>>>();

function base64UrlToBytes(segment: string): Uint8Array {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

function loadJwks(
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
  const existing = inFlightJwks.get(base);
  if (!forceRefresh && existing) return existing;

  const promise = (async () => {
    const res = await fetchImpl(`${base}/auth/v1/.well-known/jwks.json`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new QuizRoomError(
        'QUIZ_JWKS_UNAVAILABLE',
        `Supabase JWKS fetch failed (${res.status})`,
        503
      );
    }
    const body = (await res.json()) as { keys?: JwkKey[] };
    const keyMap = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
      if (!jwk.kid) continue;
      const imported = await importJwkKey(jwk);
      if (imported) keyMap.set(jwk.kid, imported);
    }
    jwksCache.set(base, { fetchedAtMs: nowMs, keys: keyMap });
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
}

/**
 * Verifies a Supabase user access token locally on Cloudflare using Supabase's
 * cached public JWKS (RS256 / ES256), eliminating per-request calls to
 * `supabase.auth.getUser()`.
 */
export async function verifySupabaseAccessTokenWithJwks(
  authorizationHeader: string | null | undefined,
  options: {
    supabaseUrl: string;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<VerifiedSupabaseJwt> {
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader?.trim() ?? '');
  if (!match?.[1]) {
    throw new QuizRoomError('QUIZ_AUTH_REQUIRED', 'Missing bearer token', 401);
  }
  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Malformed JWT', 401);
  }

  let header: { alg?: string; kid?: string };
  let payload: { sub?: string; exp?: number; email?: string; role?: string };
  try {
    header = JSON.parse(base64UrlDecodeString(parts[0])) as typeof header;
    payload = JSON.parse(base64UrlDecodeString(parts[1])) as typeof payload;
  } catch {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Malformed JWT JSON', 401);
  }

  if (!header.kid || (header.alg !== 'RS256' && header.alg !== 'ES256')) {
    throw new QuizRoomError(
      'QUIZ_JWT_UNSUPPORTED_ALG',
      'Unsupported JWT signing algorithm',
      401
    );
  }

  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  let keys = await loadJwks(options.supabaseUrl, fetchImpl, nowMs, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadJwks(options.supabaseUrl, fetchImpl, nowMs, true);
    key = keys.get(header.kid);
  }
  if (!key) {
    throw new QuizRoomError('QUIZ_JWT_UNKNOWN_KEY', 'Unknown JWT kid', 401);
  }

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToBytes(parts[2]);
  const verifyAlgo =
    header.alg === 'ES256'
      ? { name: 'ECDSA', hash: 'SHA-256' }
      : { name: 'RSASSA-PKCS1-v1_5' };

  const valid = await crypto.subtle.verify(
    verifyAlgo,
    key,
    signature,
    signingInput
  );
  if (!valid) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Invalid JWT signature', 401);
  }

  const expiresAtMs =
    typeof payload.exp === 'number' ? payload.exp * 1000 : Number.NaN;
  if (!Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs) {
    throw new QuizRoomError('QUIZ_JWT_EXPIRED', 'JWT has expired', 401);
  }
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'JWT missing subject', 401);
  }

  return {
    userId: payload.sub,
    ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
    ...(typeof payload.role === 'string' ? { role: payload.role } : {}),
    expiresAtMs,
  };
}
