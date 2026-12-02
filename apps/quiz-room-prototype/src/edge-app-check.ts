import { QuizRoomError } from './contracts';
import { base64UrlDecodeString, base64UrlEncode } from './crypto';

const APP_CHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';
const APP_CHECK_JWKS_TTL_MS = 5 * 60 * 1000;
const APP_CHECK_JWKS_TIMEOUT_MS = 2_500;
const FRESH_SESSION_TIMEOUT_MS = 2_000;
const CANONICAL_B64URL_RE = /^[A-Za-z0-9_-]+$/;

interface CachedAppCheckJwks {
  keys: Map<string, CryptoKey>;
  fetchedAtMs: number;
}

let cachedAppCheckJwks: CachedAppCheckJwks | null = null;

export function clearAppCheckJwksCacheForTests(): void {
  cachedAppCheckJwks = null;
}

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

async function loadAppCheckJwks(
  fetchImpl: typeof fetch,
  nowMs: number,
  forceRefresh: boolean
): Promise<Map<string, CryptoKey>> {
  if (
    !forceRefresh &&
    cachedAppCheckJwks &&
    nowMs - cachedAppCheckJwks.fetchedAtMs < APP_CHECK_JWKS_TTL_MS
  ) {
    return cachedAppCheckJwks.keys;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APP_CHECK_JWKS_TIMEOUT_MS);
  let body: { keys?: Array<JsonWebKey & { kid?: string; alg?: string }> };
  try {
    const res = await fetchImpl(APP_CHECK_JWKS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new QuizRoomError(
        'QUIZ_APP_ATTESTATION_REQUIRED',
        'Unable to load Firebase App Check keys',
        503
      );
    }
    body = (await res.json()) as typeof body;
  } catch (error) {
    if (error instanceof QuizRoomError) throw error;
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Firebase App Check key fetch timed out',
      503
    );
  } finally {
    clearTimeout(timer);
  }
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    try {
      const imported = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      keys.set(jwk.kid, imported);
    } catch {
      // Ignore unsupported keys in JWKS.
    }
  }
  cachedAppCheckJwks = { keys, fetchedAtMs: nowMs };
  return keys;
}

function decodeCanonicalBase64Url(segment: string): Uint8Array | null {
  if (!CANONICAL_B64URL_RE.test(segment)) return null;
  try {
    const bytes = base64UrlToBytes(segment);
    return base64UrlEncode(bytes) === segment ? bytes : null;
  } catch {
    return null;
  }
}

export async function verifyEdgeFirebaseAppCheckToken(
  token: string | null | undefined,
  config: {
    projectNumber: string;
    allowedAppIds: readonly string[];
  },
  options: { nowMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<{ issuedAtMs: number; canonicalToken: string }> {
  const trimmed = token?.trim() ?? '';
  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Valid Firebase App Check token is required',
      403
    );
  }
  const headerBytes = decodeCanonicalBase64Url(parts[0]);
  const payloadBytes = decodeCanonicalBase64Url(parts[1]);
  const signatureBytes = decodeCanonicalBase64Url(parts[2]);
  if (!headerBytes || !payloadBytes || !signatureBytes) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Noncanonical Firebase App Check token encoding',
      403
    );
  }
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    nbf?: unknown;
    iat?: unknown;
  };
  try {
    header = JSON.parse(base64UrlDecodeString(parts[0])) as typeof header;
    payload = JSON.parse(base64UrlDecodeString(parts[1])) as typeof payload;
  } catch {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Malformed Firebase App Check token',
      403
    );
  }
  if (header.alg !== 'RS256' || !header.kid) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Unsupported Firebase App Check algorithm',
      403
    );
  }

  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  let keys = await loadAppCheckJwks(fetchImpl, nowMs, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadAppCheckJwks(fetchImpl, nowMs, true);
    key = keys.get(header.kid);
  }
  if (!key) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Unknown Firebase App Check signing key',
      403
    );
  }

  const valid = await crypto.subtle
    .verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      signatureBytes,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    )
    .catch(() => false);
  if (!valid) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Invalid Firebase App Check signature',
      403
    );
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expectedIssuer = `https://firebaseappcheck.googleapis.com/${config.projectNumber}`;
  const expectedAudience = `projects/${config.projectNumber}`;
  const audMatch = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedAudience)
    : payload.aud === expectedAudience;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const nbf = typeof payload.nbf === 'number' ? payload.nbf : undefined;

  if (
    payload.iss !== expectedIssuer ||
    !audMatch ||
    !config.allowedAppIds.includes(sub) ||
    typeof payload.iat !== 'number' ||
    nowSec >= exp + 30 ||
    (nbf !== undefined && nowSec + 30 < nbf)
  ) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'Firebase App Check token claims rejected',
      403
    );
  }
  return {
    issuedAtMs: payload.iat * 1000,
    canonicalToken: `${parts[0]}.${parts[1]}.${parts[2]}`,
  };
}

/**
 * Verifies that the caller's Supabase session has not been revoked/signed out,
 * matching origin's `requireQuizUser(..., { requireFreshSession: true })`.
 * Fails closed: 401 on revoked session, 503 when Auth cannot be reached.
 */
export async function verifyFreshSupabaseSession(
  authorizationHeader: string | null | undefined,
  options: {
    supabaseUrl: string;
    supabaseAnonKey?: string;
    expectedUserId: string;
    fetchImpl?: typeof fetch;
  }
): Promise<{ userId: string; email: string | null }> {
  const anonKey = options.supabaseAnonKey?.trim();
  if (!anonKey || !authorizationHeader) {
    throw new QuizRoomError(
      'QUIZ_AUTH_UNAVAILABLE',
      'Fresh session verification is not configured on edge',
      503
    );
  }
  const base = options.supabaseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FRESH_SESSION_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${base}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authorizationHeader,
        apikey: anonKey,
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      throw new QuizRoomError(
        'QUIZ_SESSION_REVOKED',
        'Session has been revoked or signed out',
        401
      );
    }
    if (!res.ok) {
      throw new QuizRoomError(
        'QUIZ_AUTH_UNAVAILABLE',
        'Supabase Auth could not verify session freshness',
        503
      );
    }
    const body = (await res.json().catch(() => null)) as {
      id?: unknown;
      email?: unknown;
    } | null;
    if (!body || body.id !== options.expectedUserId) {
      throw new QuizRoomError(
        'QUIZ_SESSION_REVOKED',
        'Session identity could not be verified',
        401
      );
    }
    const email =
      typeof body.email === 'string' && body.email.trim().length > 0
        ? body.email
        : null;
    return { userId: options.expectedUserId, email };
  } catch (error) {
    if (error instanceof QuizRoomError) throw error;
    throw new QuizRoomError(
      'QUIZ_AUTH_UNAVAILABLE',
      'Supabase Auth verification timed out',
      503
    );
  } finally {
    clearTimeout(timer);
  }
}
