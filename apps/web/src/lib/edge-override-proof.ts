import { createHash, createHmac } from 'node:crypto';

export const EDGE_DRAFT_COOKIE_NAME = 'baci-edge-draft';
export const EDGE_AUTH_COOKIE_NAME = 'baci-edge-auth';
export const CANONICAL_DRAFT_PROOF_MATERIAL = 'baci-draft-mode-enabled:v1';
export const DEFAULT_EDGE_OVERRIDE_TTL_SECONDS = 3_600;
const CART_PROOF_BEARER_RE =
  /^Bearer\s+(cp1\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,})$/i;

function isSupabaseAuthCookieName(cookieName: string): boolean {
  const normalized = cookieName.toLowerCase();
  return (
    normalized === 'supabase-auth-token' ||
    normalized.startsWith('supabase-auth-token.') ||
    (normalized.startsWith('sb-') &&
      normalized.includes('auth-token') &&
      !normalized.endsWith('-code-verifier'))
  );
}

/**
 * Extracts ONLY Supabase auth cookies authenticated on the origin session.
 * Never binds signature-unverified `Authorization` or `x-supabase-auth-token`
 * headers, and refuses to mint cookie proof material when a non-`cp1.`
 * `Authorization` header was supplied (preventing forged-Bearer binding or
 * mobile Bearer requests from attesting unverified cookies).
 */
export function extractCanonicalEdgeAuthMaterial(
  headers: Headers
): string | null {
  const rawAuth = headers.get('authorization')?.trim() ?? '';
  if (rawAuth && !CART_PROOF_BEARER_RE.test(rawAuth)) {
    return null;
  }
  const rawCookie = headers.get('cookie');
  const authPairs: string[] = [];
  if (rawCookie && rawCookie.length <= 8_192) {
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!val || /[\r\n\0]/.test(val)) continue;
      if (isSupabaseAuthCookieName(name)) {
        authPairs.push(`${name}=${val}`);
      }
    }
  }
  return authPairs.length > 0 ? authPairs.join('\n') : null;
}

export function signOriginEdgeOverrideProofToken(options: {
  kind: 'draft' | 'auth';
  merchantId: string;
  credentialMaterial: string;
  sharedSecret: string;
  expEpochSec: number;
}): string {
  const trimmedSecret = options.sharedSecret.trim();
  if (trimmedSecret.length < 32) {
    throw new Error('EDGE_OVERRIDE_SECRET_TOO_SHORT');
  }
  const normMerchant = options.merchantId.trim().toLowerCase();
  const digestHex = createHash('sha256')
    .update(options.credentialMaterial, 'utf8')
    .digest('hex');
  const message = `baci-edge-${options.kind}:v1:${normMerchant}:${options.expEpochSec}:${digestHex}`;
  const sigB64Url = createHmac('sha256', trimmedSecret)
    .update(message, 'utf8')
    .digest('base64url');
  return `${options.expEpochSec}.${sigB64Url}`;
}

function getConfiguredEdgeProxySecret(): string | null {
  const secret = process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim() ?? '';
  return secret.length >= 32 ? secret : null;
}

function formatEdgeProofSetCookie(
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure}`;
}

export function appendEdgeAuthOverrideProofCookie(
  response: Response,
  requestHeaders: Headers,
  merchantId: string,
  ttlSeconds = DEFAULT_EDGE_OVERRIDE_TTL_SECONDS
): void {
  const secret = getConfiguredEdgeProxySecret();
  const material = extractCanonicalEdgeAuthMaterial(requestHeaders);
  if (!secret || !material || !merchantId.trim()) return;
  const expEpochSec = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = signOriginEdgeOverrideProofToken({
    kind: 'auth',
    merchantId,
    credentialMaterial: material,
    sharedSecret: secret,
    expEpochSec,
  });
  response.headers.append(
    'set-cookie',
    formatEdgeProofSetCookie(EDGE_AUTH_COOKIE_NAME, token, ttlSeconds)
  );
}

export function appendClearEdgeAuthOverrideProofCookie(
  response: Response
): void {
  if (!getConfiguredEdgeProxySecret()) return;
  response.headers.append(
    'set-cookie',
    formatEdgeProofSetCookie(EDGE_AUTH_COOKIE_NAME, '', 0)
  );
}

export interface CookieStorePort {
  get?: (name: string) => { value?: string } | undefined;
  set?: (
    name: string,
    value: string,
    options?: {
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: 'lax';
      path?: string;
      maxAge?: number;
    }
  ) => unknown;
  delete?: (name: string) => unknown;
}

export function setEdgeDraftOverrideProofOnCookieStore(
  cookieStore: CookieStorePort | null | undefined,
  merchantId: string,
  ttlSeconds = DEFAULT_EDGE_OVERRIDE_TTL_SECONDS
): void {
  const secret = getConfiguredEdgeProxySecret();
  if (!secret || !merchantId.trim() || typeof cookieStore?.set !== 'function') {
    return;
  }
  const expEpochSec = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = signOriginEdgeOverrideProofToken({
    kind: 'draft',
    merchantId,
    credentialMaterial: CANONICAL_DRAFT_PROOF_MATERIAL,
    sharedSecret: secret,
    expEpochSec,
  });
  cookieStore.set(EDGE_DRAFT_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ttlSeconds,
  });
}

export function clearEdgeDraftOverrideProofOnCookieStore(
  cookieStore: CookieStorePort | null | undefined
): void {
  if (!getConfiguredEdgeProxySecret()) return;
  if (typeof cookieStore?.delete === 'function') {
    cookieStore.delete(EDGE_DRAFT_COOKIE_NAME);
  }
}
