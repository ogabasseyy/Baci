import { createHash, createHmac } from 'node:crypto';

export const EDGE_DRAFT_COOKIE_NAME = 'baci-edge-draft';
export const EDGE_AUTH_COOKIE_NAME = 'baci-edge-auth';
export const DEFAULT_EDGE_OVERRIDE_TTL_SECONDS = 3_600;
const CLOCK_SKEW_TOLERANCE_SECONDS = 30;
const BEARER_TOKEN_RE = /^Bearer\s+([A-Za-z0-9_.-]+)$/i;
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

function isNonExpiredSyntacticJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [rawHeader, rawPayload, rawSig] = parts;
  if (
    !rawHeader ||
    !rawPayload ||
    !rawSig ||
    rawSig.length < 8 ||
    !/^[A-Za-z0-9_-]+$/.test(rawSig) ||
    !/^[A-Za-z0-9_-]+$/.test(rawHeader) ||
    !/^[A-Za-z0-9_-]+$/.test(rawPayload)
  ) {
    return false;
  }
  try {
    const header = JSON.parse(
      Buffer.from(rawHeader, 'base64url').toString('utf8')
    ) as { alg?: unknown };
    const payload = JSON.parse(
      Buffer.from(rawPayload, 'base64url').toString('utf8')
    ) as { sub?: unknown; exp?: unknown };
    if (
      !header ||
      typeof header !== 'object' ||
      typeof header.alg !== 'string' ||
      !header.alg.trim() ||
      header.alg.toLowerCase() === 'none'
    ) {
      return false;
    }
    if (
      !payload ||
      typeof payload !== 'object' ||
      typeof payload.sub !== 'string' ||
      !payload.sub.trim()
    ) {
      return false;
    }
    if (payload.exp !== undefined) {
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
        return false;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (payload.exp + CLOCK_SKEW_TOLERANCE_SECONDS <= nowSec) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function extractCanonicalEdgeAuthMaterial(
  headers: Headers
): string | null {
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
  const rawAuth = headers.get('authorization');
  let bearerHeader: string | null = null;
  if (
    rawAuth &&
    rawAuth.length <= 8_192 &&
    !/[\r\n\0]/.test(rawAuth) &&
    !CART_PROOF_BEARER_RE.test(rawAuth.trim())
  ) {
    const match = BEARER_TOKEN_RE.exec(rawAuth.trim());
    if (match?.[1] && isNonExpiredSyntacticJwt(match[1])) {
      bearerHeader = `Bearer ${match[1]}`;
    }
  }
  const rawSupa = headers.get('x-supabase-auth-token');
  let supaHeader: string | null = null;
  if (
    rawSupa &&
    rawSupa.length <= 8_192 &&
    !/[\r\n\0]/.test(rawSupa) &&
    isNonExpiredSyntacticJwt(rawSupa.trim())
  ) {
    supaHeader = rawSupa.trim();
  }
  const parts = [
    ...authPairs,
    ...(bearerHeader ? [bearerHeader] : []),
    ...(supaHeader ? [`x-supabase-auth-token=${supaHeader}`] : []),
  ];
  return parts.length > 0 ? parts.join('\n') : null;
}

export function extractCanonicalEdgeDraftMaterial(cookies: {
  prerenderBypass?: string | null;
  nextPreviewData?: string | null;
}): string | null {
  const pairs: string[] = [];
  const bypass = cookies.prerenderBypass?.trim();
  const preview = cookies.nextPreviewData?.trim();
  if (bypass && !/[\r\n\0]/.test(bypass)) {
    pairs.push(`__prerender_bypass=${bypass}`);
  }
  if (preview && !/[\r\n\0]/.test(preview)) {
    pairs.push(`__next_preview_data=${preview}`);
  }
  return pairs.length > 0 ? pairs.join('; ') : null;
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
  if (
    !secret ||
    !merchantId.trim() ||
    typeof cookieStore?.get !== 'function' ||
    typeof cookieStore?.set !== 'function'
  ) {
    return;
  }
  const material = extractCanonicalEdgeDraftMaterial({
    prerenderBypass: cookieStore.get('__prerender_bypass')?.value ?? null,
    nextPreviewData: cookieStore.get('__next_preview_data')?.value ?? null,
  });
  if (!material) return;
  const expEpochSec = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = signOriginEdgeOverrideProofToken({
    kind: 'draft',
    merchantId,
    credentialMaterial: material,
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
