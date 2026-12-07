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
  if (cookieName === '__Host-csrf-token' || cookieName === 'csrf-token') {
    return true;
  }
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
  const rawList =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie') ?? '']
        : [];
  const accepted: string[] = [];
  for (const line of rawList) {
    if (!line || line.length > 4_096 || /[\r\n\0]/.test(line)) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    if (
      name === '__prerender_bypass' ||
      name === '__next_preview_data' ||
      isSupabaseAuthCookieName(name) ||
      isOriginApiCookieName(name, merchantId)
    ) {
      accepted.push(line);
    }
  }
  return accepted;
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

const COMPACT_JWS_RE =
  /^[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}$/;
const BEARER_JWS_RE =
  /^Bearer\s+([A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,})$/i;

function extractValidatedBearerJwtHeader(raw: string | null): string | null {
  if (!raw || raw.length > 8_192 || /[\r\n\0]/.test(raw)) return null;
  const match = BEARER_JWS_RE.exec(raw.trim());
  return match?.[1] ? `Bearer ${match[1]}` : null;
}

function extractValidatedCompactJwt(raw: string | null): string | null {
  if (!raw || raw.length > 8_192 || /[\r\n\0]/.test(raw)) return null;
  const trimmed = raw.trim();
  return COMPACT_JWS_RE.test(trimmed) ? trimmed : null;
}

export function extractOriginForwardedCredentials(
  headers: Headers,
  merchantId?: string
): OriginForwardedCredentials {
  const rawCookie = headers.get('cookie');
  const pairs: string[] = [];
  let hasDraftCookie = false;
  let hasAuthCookie = false;
  let hasOriginApiCookie = false;

  if (rawCookie && rawCookie.length <= 8_192) {
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!val || /[\r\n\0]/.test(val)) continue;
      if (DRAFT_COOKIE_NAMES.has(name)) {
        hasDraftCookie = true;
        pairs.push(`${name}=${val}`);
      } else if (isSupabaseAuthCookieName(name)) {
        hasAuthCookie = true;
        pairs.push(`${name}=${val}`);
      } else if (isOriginApiCookieName(name, merchantId)) {
        hasOriginApiCookie = true;
        pairs.push(`${name}=${val}`);
      }
    }
  }

  const authorizationHeader = extractValidatedBearerJwtHeader(
    headers.get('authorization')
  );
  const isCartProofBearer =
    authorizationHeader !== null &&
    /^Bearer\s+cp1\./i.test(authorizationHeader);
  const supabaseAuthTokenHeader = extractValidatedCompactJwt(
    headers.get('x-supabase-auth-token')
  );

  return {
    cookieHeader: pairs.length > 0 ? pairs.join('; ') : null,
    authorizationHeader,
    supabaseAuthTokenHeader,
    hasDraftCookie,
    hasAuthSession:
      hasAuthCookie ||
      (authorizationHeader !== null && !isCartProofBearer) ||
      supabaseAuthTokenHeader !== null,
    hasOriginApiCredential: hasOriginApiCookie || isCartProofBearer,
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
    if (key !== '__baci_metadata_cache_bucket') {
      hasNonBucketQuery = true;
    }
    if (FILTER_QUERY_KEYS.has(key)) {
      hasFilterQuery = true;
    }
  }
  if (!hasNonBucketQuery) return false;

  const first = (segments[0] ?? '').toLowerCase();
  const second = (segments[1] ?? '').toLowerCase();

  // Legacy blog thumbnail canonicalization (`?thumbnail_id=...` / `?_thumbnail_id=...`)
  // must reach the platform origin so `legacy-routing.ts` emits its 301 canonical redirect.
  if (
    (normPath === '/blog' || first === 'blog') &&
    (searchParams.has('thumbnail_id') || searchParams.has('_thumbnail_id'))
  ) {
    return true;
  }

  // Compare hubs and PDPs proxy to origin on any query parameter except internal cache bucket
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

  // Blog, search, products root, and 1-segment category listings proxy on filter query keys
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
  if (input.isPreview || (upper !== 'GET' && upper !== 'HEAD')) {
    return false;
  }
  if (
    input.normPath === '/_baci/catalog' ||
    input.normPath.startsWith('/_baci/assets/')
  ) {
    return false;
  }

  if (input.credentials.hasDraftCookie || input.credentials.hasAuthSession) {
    return true;
  }

  // Next.js App Router Flight / prefetch requests expect RSC payload from origin
  if (
    input.headers.get('rsc') === '1' ||
    input.headers.has('next-router-prefetch') ||
    input.headers.has('next-router-state-tree')
  ) {
    return true;
  }

  // Markdown content negotiation (Accept: text/markdown)
  const firstLower = (input.segments[0] ?? '').toLowerCase();
  if (
    (input.normPath === '/' ||
      !MARKDOWN_EXCLUDED_FIRST_SEGMENTS.has(firstLower)) &&
    input.headers.get('accept')?.toLowerCase().includes('text/markdown')
  ) {
    return true;
  }

  // Locale-sensitive blog post rendering (/blog/:postSlug with Accept-Language)
  const secondLower = (input.segments[1] ?? '').toLowerCase();
  if (
    input.segments.length === 2 &&
    firstLower === 'blog' &&
    secondLower &&
    secondLower !== 'author' &&
    secondLower !== 'category' &&
    input.headers.get('accept-language')?.trim()
  ) {
    return true;
  }

  return false;
}
