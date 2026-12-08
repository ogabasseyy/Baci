import {
  extractValidatedBearerHeader,
  extractValidatedCompactJwt,
} from './edge-jwt-validator';
import {
  EDGE_AUTH_COOKIE_NAME,
  EDGE_DRAFT_COOKIE_NAME,
} from './edge-override-constants';
import { verifyEdgeOverrideProofToken } from './edge-override-tokens';

const DRAFT_COOKIE_NAMES = new Set([
  '__prerender_bypass',
  '__next_preview_data',
]);
const FILTER_QUERY_KEYS = new Set(
  'brand|brands|color|colors|condition|category|displaySize|displayType|maxPrice|minPrice|page|q|query|ram|search|simType|storage|variantId|variant_id'.split(
    '|'
  )
);
const MARKDOWN_EXCLUDED_FIRST_SEGMENTS = new Set(
  'auth.md|openapi.json|agent-commerce.json|agent-trust.json|llms.txt|llms-full.txt|robots.txt|api|_next|_baci|assets|published|.well-known'.split(
    '|'
  )
);

export function isOriginApiCookieName(
  cookieName: string,
  merchantId?: string
): boolean {
  if (cookieName === '__Host-csrf-token' || cookieName === 'csrf-token')
    return true;
  const normId = merchantId?.trim().toLowerCase();
  if (!normId) return false;
  return (
    cookieName === `baci-cart-${normId}` ||
    cookieName === `baci-cart-hint-${normId}` ||
    cookieName === `baci-checkout-recovery-${normId}` ||
    cookieName === `baci-checkout-reconcile-${normId}`
  );
}

export function extractAllowedOriginSetCookies(
  headers: Headers,
  merchantId?: string
): string[] {
  const single = headers.get('set-cookie');
  const rawList =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : single
        ? [single]
        : [];
  return rawList.filter((line) => {
    if (!line || line.length > 4_096 || /[\r\n\0]/.test(line)) return false;
    const eq = line.indexOf('=');
    if (eq <= 0) return false;
    const name = line.slice(0, eq).trim();
    return (
      DRAFT_COOKIE_NAMES.has(name) ||
      name === EDGE_DRAFT_COOKIE_NAME ||
      name === EDGE_AUTH_COOKIE_NAME ||
      isSupabaseAuthCookieName(name) ||
      isOriginApiCookieName(name, merchantId)
    );
  });
}

export function isSupabaseAuthCookieName(cookieName: string): boolean {
  const normalized = cookieName.toLowerCase();
  return (
    normalized === 'supabase-auth-token' ||
    normalized.startsWith('supabase-auth-token.') ||
    (normalized.startsWith('sb-') &&
      normalized.includes('auth-token') &&
      !normalized.endsWith('-code-verifier'))
  );
}

export interface OriginForwardedCredentials {
  cookieHeader: string | null;
  authorizationHeader: string | null;
  supabaseAuthTokenHeader: string | null;
  hasDraftCookie: boolean;
  hasAuthSession: boolean;
  hasOriginApiCredential?: boolean;
}

function parseRawForwardedCredentials(headers: Headers, merchantId?: string) {
  const rawCookie = headers.get('cookie');
  const forwardedPairs: string[] = [];
  const draftPairs: string[] = [];
  const authPairs: string[] = [];
  let rawDraftProof: string | null = null;
  let rawAuthProof: string | null = null;
  let hasOriginApiCookie = false;

  if (rawCookie && rawCookie.length <= 8_192) {
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!val || /[\r\n\0]/.test(val)) continue;
      if (name === EDGE_DRAFT_COOKIE_NAME) rawDraftProof = val;
      else if (name === EDGE_AUTH_COOKIE_NAME) rawAuthProof = val;
      else if (DRAFT_COOKIE_NAMES.has(name)) draftPairs.push(`${name}=${val}`);
      else if (isSupabaseAuthCookieName(name)) {
        authPairs.push(`${name}=${val}`);
        forwardedPairs.push(`${name}=${val}`);
      } else if (isOriginApiCookieName(name, merchantId)) {
        hasOriginApiCookie = true;
        forwardedPairs.push(`${name}=${val}`);
      }
    }
  }
  const bearer = extractValidatedBearerHeader(headers.get('authorization'));
  const supabaseAuthTokenHeader = extractValidatedCompactJwt(
    headers.get('x-supabase-auth-token')
  );
  const authParts = [
    ...authPairs,
    ...(bearer.header && !bearer.isCartProof ? [bearer.header] : []),
    ...(supabaseAuthTokenHeader
      ? [`x-supabase-auth-token=${supabaseAuthTokenHeader}`]
      : []),
  ];
  return {
    forwardedPairs,
    draftPairs,
    rawDraftProof,
    rawAuthProof,
    authorizationHeader: bearer.header,
    isCartProofBearer: bearer.isCartProof,
    supabaseAuthTokenHeader,
    authMaterial: authParts.length > 0 ? authParts.join('\n') : null,
    hasOriginApiCookie,
  };
}

export function extractOriginForwardedCredentials(
  headers: Headers,
  merchantId?: string
): OriginForwardedCredentials {
  const parsed = parseRawForwardedCredentials(headers, merchantId);
  return {
    cookieHeader:
      parsed.forwardedPairs.length > 0
        ? parsed.forwardedPairs.join('; ')
        : null,
    authorizationHeader: parsed.authorizationHeader,
    supabaseAuthTokenHeader: parsed.supabaseAuthTokenHeader,
    hasDraftCookie: false,
    hasAuthSession: false,
    hasOriginApiCredential:
      parsed.hasOriginApiCookie ||
      parsed.isCartProofBearer ||
      parsed.authMaterial !== null,
  };
}

export async function verifyOriginForwardedCredentials(
  headers: Headers,
  merchantId?: string,
  edgeProxySharedSecret?: string,
  nowMs?: number
): Promise<OriginForwardedCredentials> {
  const parsed = parseRawForwardedCredentials(headers, merchantId);
  const hasDraftCookie = await verifyEdgeOverrideProofToken({
    kind: 'draft',
    rawToken: parsed.rawDraftProof,
    merchantId,
    credentialMaterial:
      parsed.draftPairs.length > 0 ? parsed.draftPairs.join('; ') : null,
    sharedSecret: edgeProxySharedSecret,
    nowMs,
  });
  const hasAuthSession = await verifyEdgeOverrideProofToken({
    kind: 'auth',
    rawToken: parsed.rawAuthProof,
    merchantId,
    credentialMaterial: parsed.authMaterial,
    sharedSecret: edgeProxySharedSecret,
    nowMs,
  });
  const allCookies = hasDraftCookie
    ? [...parsed.forwardedPairs, ...parsed.draftPairs]
    : parsed.forwardedPairs;
  return {
    cookieHeader: allCookies.length > 0 ? allCookies.join('; ') : null,
    authorizationHeader: parsed.authorizationHeader,
    supabaseAuthTokenHeader: parsed.supabaseAuthTokenHeader,
    hasDraftCookie,
    hasAuthSession,
    hasOriginApiCredential:
      parsed.hasOriginApiCookie ||
      parsed.isCartProofBearer ||
      parsed.authMaterial !== null,
  };
}

export function isQueryDependentOriginOverride(
  normPath: string,
  segments: readonly string[],
  searchParams?: URLSearchParams
): boolean {
  if (!searchParams || searchParams.size === 0) return false;
  let hasNonBucketQuery = false;
  let hasFilterQuery = false;
  for (const key of searchParams.keys()) {
    if (key !== '__baci_metadata_cache_bucket') hasNonBucketQuery = true;
    if (FILTER_QUERY_KEYS.has(key)) hasFilterQuery = true;
  }
  if (!hasNonBucketQuery) return false;
  const first = (segments[0] ?? '').toLowerCase();
  const second = (segments[1] ?? '').toLowerCase();
  if (
    (normPath === '/blog' || first === 'blog') &&
    (searchParams.has('thumbnail_id') || searchParams.has('_thumbnail_id'))
  ) {
    return true;
  }
  if (
    normPath === '/compare' ||
    (segments.length === 2 && second === 'compare') ||
    (segments.length === 2 && first === 'products' && Boolean(second)) ||
    (segments.length === 2 &&
      first !== 'blog' &&
      first !== 'pages' &&
      Boolean(first) &&
      Boolean(second))
  ) {
    return true;
  }
  if (
    normPath === '/blog' ||
    (segments.length === 3 &&
      first === 'blog' &&
      (second === 'author' || second === 'category')) ||
    normPath === '/products' ||
    normPath === '/search' ||
    (segments.length === 1 &&
      Boolean(first) &&
      !['about', 'contact', 'faq', 'returns', 'shipping', 'warranty'].includes(
        first
      ) &&
      !first.startsWith('privacy') &&
      !first.startsWith('terms'))
  ) {
    return hasFilterQuery;
  }
  return false;
}

export function shouldOverrideUserWorkerToOrigin(input: {
  method: string;
  normPath: string;
  segments: readonly string[];
  headers: Headers;
  isPreview: boolean;
  credentials: OriginForwardedCredentials;
}): boolean {
  const upper = input.method.toUpperCase();
  if (input.isPreview || (upper !== 'GET' && upper !== 'HEAD')) return false;
  if (
    input.normPath === '/_baci/catalog' ||
    input.normPath.startsWith('/_baci/assets/')
  ) {
    return false;
  }
  const firstLower = (input.segments[0] ?? '').toLowerCase();
  if (
    input.credentials.hasAuthSession ||
    (input.credentials.hasDraftCookie &&
      (input.normPath === '/blog' || firstLower === 'blog')) ||
    input.headers.get('rsc') === '1' ||
    input.headers.has('next-router-prefetch') ||
    input.headers.has('next-router-state-tree')
  ) {
    return true;
  }
  if (
    (input.normPath === '/' ||
      !MARKDOWN_EXCLUDED_FIRST_SEGMENTS.has(firstLower)) &&
    input.headers.get('accept')?.toLowerCase().includes('text/markdown')
  ) {
    return true;
  }
  const secondLower = (input.segments[1] ?? '').toLowerCase();
  return Boolean(
    input.segments.length === 2 &&
      firstLower === 'blog' &&
      secondLower &&
      secondLower !== 'author' &&
      secondLower !== 'category' &&
      input.headers.get('accept-language')?.trim()
  );
}
