import { type NextRequest, NextResponse } from 'next/server';
import { hasStorefrontAuthSessionHint } from '@/lib/proxy/request-classification';
import { SingleFlight } from '@/lib/single-flight';
import { isStorefrontDocumentNavigation } from '@/lib/storefront-document-navigation';
import { createPublicClient } from '@/lib/supabase/public';
import { hasVerifiedEdgeProxyToken } from './edge-proxy-auth';

export interface EdgeStorefrontRoutingState {
  edgeEnabled: boolean;
  customDomain: string | null;
  edgeSwitchedAt: string | null;
  lookupFailed?: boolean;
}

interface RoutingCacheEntry {
  value: EdgeStorefrontRoutingState;
  expiresAt: number;
}

const EDGE_ROUTING_CACHE_TTL_MS = 60_000;
const EDGE_ENABLED_CACHE_TTL_MS = 5_000;
const EDGE_ROUTING_FAILURE_TTL_MS = 5_000;
const MAX_EDGE_ROUTING_CACHE = 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ISOLATED_STORE_ROOT =
  process.env.NEXT_PUBLIC_ISOLATED_STORE_DOMAIN || 'mybaci.store';

// Must match Dispatch Worker ROW4_COMMERCE_SEGMENTS so platform-delegated routes never 307-loop.
export const EDGE_DELEGATED_PLATFORM_SEGMENTS: ReadonlySet<string> = new Set([
  'checkout',
  'order-success',
  'track-order',
  'gift-cards',
  'wallet',
  'wishlist',
  'account',
  'my-account',
  'delete-account',
  'receipts',
  'imei-check',
  'member-status',
  'quiz',
  'repair',
  'repairs',
  'reviews',
  'santa-savings',
  'swap',
  'unlock-orders',
  'storefront',
]);

function isEdgeDelegatedPlatformPath(pathname: string): boolean {
  const firstSegment = pathname.split('/').filter(Boolean)[0]?.toLowerCase();
  return Boolean(
    firstSegment && EDGE_DELEGATED_PLATFORM_SEGMENTS.has(firstSegment)
  );
}

const edgeRoutingCache = new Map<string, RoutingCacheEntry>();
const edgeRoutingEpochBySlug = new Map<string, number>();
const edgeRoutingInFlight = new SingleFlight<EdgeStorefrontRoutingState>();

const DEFAULT_DISABLED_STATE: EdgeStorefrontRoutingState = Object.freeze({
  edgeEnabled: false,
  customDomain: null,
  edgeSwitchedAt: null,
});

// Never carry forward an expired cached customDomain onto LOOKUP_FAILED_STATE:
// `subdomain-routing.ts` merges live `getCustomDomainForSlug(subdomain)` (which is
// actively invalidated on domain removal/change), so a removed domain serves
// `<slug>.usebaci.com` directly during a 5s RPC outage instead of 307-redirecting
// to a stale or released hostname.
const LOOKUP_FAILED_STATE: EdgeStorefrontRoutingState = Object.freeze({
  edgeEnabled: false,
  customDomain: null,
  edgeSwitchedAt: null,
  lookupFailed: true,
});

function setCachedRoutingState(
  slug: string,
  value: EdgeStorefrontRoutingState,
  ttlMs: number
): EdgeStorefrontRoutingState {
  if (edgeRoutingCache.size >= MAX_EDGE_ROUTING_CACHE) {
    const oldest = edgeRoutingCache.keys().next().value;
    if (oldest !== undefined) edgeRoutingCache.delete(oldest);
  }
  edgeRoutingCache.set(slug, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function invalidateEdgeStorefrontRoutingCacheForSlug(
  merchantSlug: string
): void {
  const slug = merchantSlug.trim().toLowerCase();
  if (!slug) return;
  edgeRoutingCache.delete(slug);
  edgeRoutingEpochBySlug.set(slug, (edgeRoutingEpochBySlug.get(slug) ?? 0) + 1);
}

export function resetEdgeStorefrontRoutingCacheForTests(): void {
  edgeRoutingCache.clear();
  edgeRoutingEpochBySlug.clear();
}

export async function getEdgeStorefrontRoutingForSlug(
  merchantSlug: string
): Promise<EdgeStorefrontRoutingState> {
  if (process.env.STOREFRONT_EDGE_ROUTING_ENABLED !== 'true') {
    return DEFAULT_DISABLED_STATE;
  }
  const slug = merchantSlug.trim().toLowerCase();
  if (!slug) return DEFAULT_DISABLED_STATE;

  const now = Date.now();
  const cached = edgeRoutingCache.get(slug);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const epochAtStart = edgeRoutingEpochBySlug.get(slug) ?? 0;
  const cacheIfCurrent = (value: EdgeStorefrontRoutingState, ttlMs: number) =>
    (edgeRoutingEpochBySlug.get(slug) ?? 0) === epochAtStart
      ? setCachedRoutingState(slug, value, ttlMs)
      : value;

  return await edgeRoutingInFlight.run(`${slug}:${epochAtStart}`, async () => {
    try {
      const { data, error } = await createPublicClient({
        clientInfo: 'baci-edge-routing-resolver',
      }).rpc('resolve_storefront_edge_routing', { p_slug: slug });

      if (error) {
        return cacheIfCurrent(LOOKUP_FAILED_STATE, EDGE_ROUTING_FAILURE_TTL_MS);
      }

      const row = Array.isArray(data) ? data[0] : data;
      const value: EdgeStorefrontRoutingState =
        row && typeof row === 'object'
          ? {
              edgeEnabled: Boolean(
                (row as { edge_enabled?: unknown }).edge_enabled
              ),
              customDomain:
                typeof (row as { custom_domain?: unknown }).custom_domain ===
                'string'
                  ? (row as { custom_domain: string }).custom_domain
                  : null,
              edgeSwitchedAt:
                typeof (row as { edge_switched_at?: unknown })
                  .edge_switched_at === 'string'
                  ? (row as { edge_switched_at: string }).edge_switched_at
                  : null,
            }
          : DEFAULT_DISABLED_STATE;

      return cacheIfCurrent(
        value,
        value.edgeEnabled
          ? EDGE_ENABLED_CACHE_TTL_MS
          : EDGE_ROUTING_CACHE_TTL_MS
      );
    } catch {
      return cacheIfCurrent(LOOKUP_FAILED_STATE, EDGE_ROUTING_FAILURE_TTL_MS);
    }
  });
}

function hasNextDraftModeCookie(request: NextRequest): boolean {
  const bypass = request.cookies.get('__prerender_bypass')?.value;
  const preview = request.cookies.get('__next_preview_data')?.value;
  return Boolean(bypass?.length || preview?.length);
}

export function buildReversibleEdgeStorefrontRedirect(options: {
  request: NextRequest;
  subdomain: string;
  pathname: string;
  customDomain: string | null;
  edgeEnabled: boolean;
  edgeSwitchedAt?: string | null;
  lookupFailed?: boolean;
  isMachineOrSitemapPath: boolean;
}): NextResponse | null {
  const {
    request,
    subdomain,
    pathname,
    customDomain,
    edgeEnabled,
    edgeSwitchedAt = null,
    lookupFailed = false,
    isMachineOrSitemapPath,
  } = options;

  // Verified edge-origin proxy requests, Next.js draft-mode sessions (whose host-scoped
  // `__prerender_bypass`/`__next_preview_data` cookies would be dropped across origins),
  // Row 4 platform-delegated paths, and machine-readable endpoints stay on `<slug>.usebaci.com`.
  if (
    hasVerifiedEdgeProxyToken(request) ||
    hasNextDraftModeCookie(request) ||
    isEdgeDelegatedPlatformPath(pathname) ||
    isMachineOrSitemapPath
  ) {
    return null;
  }

  // When edge routing is active, authenticated shopper sessions, Next router-data prefetches,
  // and `Accept: text/markdown` content negotiation stay on `<slug>.usebaci.com` directly.
  if (
    edgeEnabled &&
    (hasStorefrontAuthSessionHint(request) ||
      !isStorefrontDocumentNavigation(request.method, request.headers) ||
      Boolean(
        request.headers.get('accept')?.toLowerCase().includes('text/markdown')
      ))
  ) {
    return null;
  }

  if (!edgeEnabled && !lookupFailed) {
    if (!customDomain) return null;
    const isReversibleEdgePlatform =
      process.env.STOREFRONT_EDGE_ROUTING_ENABLED === 'true';
    const legacyRedirect = NextResponse.redirect(
      `https://${customDomain}${pathname}${request.nextUrl.search}`,
      isReversibleEdgePlatform ? 307 : 301
    );
    if (isReversibleEdgePlatform) {
      legacyRedirect.headers.set('cache-control', 'private, no-store');
    }
    return legacyRedirect;
  }

  if (!edgeEnabled) {
    if (!customDomain) return null;
    const unknownStatusRedirect = NextResponse.redirect(
      `https://${customDomain}${pathname}${request.nextUrl.search}`,
      307
    );
    unknownStatusRedirect.headers.set('cache-control', 'private, no-store');
    return unknownStatusRedirect;
  }

  const targetHost = customDomain || `${subdomain}.${ISOLATED_STORE_ROOT}`;
  const response = NextResponse.redirect(
    `https://${targetHost}${pathname}${request.nextUrl.search}`,
    307
  );
  response.headers.set('cache-control', 'private, no-store');
  if (edgeSwitchedAt) {
    const switchedMs = Date.parse(edgeSwitchedAt);
    const nowMs = Date.now();
    if (
      Number.isFinite(switchedMs) &&
      nowMs >= switchedMs &&
      nowMs < switchedMs + SEVEN_DAYS_MS
    ) {
      // Omit "storage" and "cookies" on <slug>.usebaci.com because /checkout is
      // hosted on this same platform origin and persists the active guest cart in
      // localStorage ("baci-cart"); clearing "cache" + "executionContexts" evicts
      // stale cached storefront documents/contexts without wiping checkout state.
      response.headers.set('clear-site-data', '"cache", "executionContexts"');
    }
  }
  return response;
}
