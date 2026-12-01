import { QuizRoomError } from './contracts';
import { base64UrlDecodeString } from './crypto';

export interface VerifiedSupabaseJwt {
  userId: string;
  email?: string;
  role: string;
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
const JWKS_FORCED_REFRESH_COOLDOWN_MS = 30 * 1000;
const JWKS_UNKNOWN_KID_TTL_MS = 30 * 1000;
const MAX_UNKNOWN_KID_ENTRIES = 500;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const jwksCache = new Map<string, CachedJwks>();
const inFlightJwks = new Map<string, Promise<Map<string, CryptoKey>>>();
const unknownKidCache = new Map<string, number>();

function base64UrlToBytes(segment: string): Uint8Array {
  try {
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
  } catch {
    throw new QuizRoomError(
      'QUIZ_JWT_INVALID',
      'Malformed JWT signature encoding',
      401
    );
  }
}

function isKnownUnknownKid(base: string, kid: string, nowMs: number): boolean {
  const key = `${base}:${kid}`;
  const expiresAtMs = unknownKidCache.get(key);
  if (expiresAtMs === undefined) return false;
  if (nowMs >= expiresAtMs) {
    unknownKidCache.delete(key);
    return false;
  }
  return true;
}

function rememberUnknownKid(base: string, kid: string, nowMs: number): void {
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
  // Always coalesce concurrent JWKS refreshes (including forced unknown-kid refreshes).
  const existing = inFlightJwks.get(base);
  if (existing) return existing;

  // Rate-limit forced refreshes so unknown-kid floods cannot amplify upstream calls.
  if (
    forceRefresh &&
    cached &&
    nowMs - cached.fetchedAtMs < JWKS_FORCED_REFRESH_COOLDOWN_MS
  ) {
    return Promise.resolve(cached.keys);
  }

  const promise = (async () => {
    let res: Response;
    try {
      res = await fetchImpl(`${base}/auth/v1/.well-known/jwks.json`, {
        headers: { Accept: 'application/json' },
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
    let body: { keys?: JwkKey[] };
    try {
      body = (await res.json()) as { keys?: JwkKey[] };
    } catch {
      throw new QuizRoomError(
        'QUIZ_JWKS_UNAVAILABLE',
        'Supabase JWKS response was not valid JSON',
        503
      );
    }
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
  unknownKidCache.clear();
}

/**
 * Verifies a Supabase user access token locally on Cloudflare using Supabase's
 * cached public JWKS (RS256 / ES256), eliminating per-request calls to
 * `supabase.auth.getUser()`.
 *
 * Deployment precondition: the Supabase project must use asymmetric JWT
 * signing keys (RS256 or ES256) published at `/auth/v1/.well-known/jwks.json`.
 * Symmetric HS256 tokens are intentionally rejected here (use `verifyBearerJwt`
 * with `QUIZ_JWT_SECRET` for legacy symmetric verification).
 */
export async function verifySupabaseAccessTokenWithJwks(
  authorizationHeader: string | null | undefined,
  options: {
    supabaseUrl: string;
    expectedIssuer?: string;
    expectedAudience?: string;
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
  let payload: {
    sub?: unknown;
    exp?: unknown;
    nbf?: unknown;
    iss?: unknown;
    aud?: unknown;
    email?: unknown;
    role?: unknown;
    is_anonymous?: unknown;
  };
  try {
    header = JSON.parse(base64UrlDecodeString(parts[0])) as typeof header;
    payload = JSON.parse(base64UrlDecodeString(parts[1])) as typeof payload;
  } catch {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Malformed JWT JSON', 401);
  }

  if (
    !header ||
    typeof header !== 'object' ||
    !payload ||
    typeof payload !== 'object'
  ) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Malformed JWT payload', 401);
  }

  if (
    typeof header.kid !== 'string' ||
    header.kid.trim().length === 0 ||
    (header.alg !== 'RS256' && header.alg !== 'ES256')
  ) {
    throw new QuizRoomError(
      'QUIZ_JWT_UNSUPPORTED_ALG',
      'Unsupported JWT signing algorithm',
      401
    );
  }

  const base = options.supabaseUrl.replace(/\/+$/, '');
  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;

  if (isKnownUnknownKid(base, header.kid, nowMs)) {
    throw new QuizRoomError('QUIZ_JWT_UNKNOWN_KEY', 'Unknown JWT kid', 401);
  }

  let keys = await loadJwks(base, fetchImpl, nowMs, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadJwks(base, fetchImpl, nowMs, true);
    key = keys.get(header.kid);
  }
  if (!key) {
    rememberUnknownKid(base, header.kid, nowMs);
    throw new QuizRoomError('QUIZ_JWT_UNKNOWN_KEY', 'Unknown JWT kid', 401);
  }

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToBytes(parts[2]);
  const verifyAlgo =
    header.alg === 'ES256'
      ? { name: 'ECDSA', hash: 'SHA-256' }
      : { name: 'RSASSA-PKCS1-v1_5' };

  let valid = false;
  try {
    valid = await crypto.subtle.verify(
      verifyAlgo,
      key,
      signature,
      signingInput
    );
  } catch {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Invalid JWT signature', 401);
  }
  if (!valid) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'Invalid JWT signature', 401);
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expiresAtMs =
    typeof payload.exp === 'number' ? payload.exp * 1000 : Number.NaN;
  if (!Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs) {
    throw new QuizRoomError('QUIZ_JWT_EXPIRED', 'JWT has expired', 401);
  }
  if (typeof payload.nbf === 'number' && nowSec < payload.nbf) {
    throw new QuizRoomError(
      'QUIZ_JWT_NOT_ACTIVE',
      'JWT is not active yet',
      401
    );
  }

  const expectedIssuer = options.expectedIssuer ?? `${base}/auth/v1`;
  if (payload.iss !== expectedIssuer) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'JWT issuer mismatch', 401);
  }

  const expectedAudience = options.expectedAudience ?? 'authenticated';
  const matchesAud = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedAudience)
    : payload.aud === expectedAudience;
  if (!matchesAud) {
    throw new QuizRoomError('QUIZ_JWT_INVALID', 'JWT audience mismatch', 401);
  }

  if (payload.role !== 'authenticated') {
    throw new QuizRoomError(
      'QUIZ_JWT_INVALID',
      'JWT role must be authenticated',
      401
    );
  }
  if (payload.is_anonymous === true) {
    throw new QuizRoomError(
      'QUIZ_JWT_INVALID',
      'Anonymous users cannot request quiz attestation',
      401
    );
  }
  if (typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub)) {
    throw new QuizRoomError(
      'QUIZ_JWT_INVALID',
      'JWT subject must be a valid UUID',
      401
    );
  }

  return {
    userId: payload.sub,
    ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
    role: payload.role,
    expiresAtMs,
  };
}
