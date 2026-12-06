import { timingSafeEqual } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { SingleFlight } from '@/lib/single-flight';
import { createPublicClient } from '@/lib/supabase/public';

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
const EDGE_ROUTING_FAILURE_TTL_MS = 5_000;
const MAX_EDGE_ROUTING_CACHE = 1000;
const ISOLATED_STORE_ROOT =
  process.env.NEXT_PUBLIC_ISOLATED_STORE_DOMAIN || 'mybaci.store';

// Must match Dispatch Worker ROW4_COMMERCE_SEGMENTS so platform-delegated routes never 307-loop.
const EDGE_DELEGATED_PLATFORM_SEGMENTS = new Set([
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
const edgeRoutingInFlight = new SingleFlight<EdgeStorefrontRoutingState>();

const DEFAULT_DISABLED_STATE: EdgeStorefrontRoutingState = Object.freeze({
  edgeEnabled: false,
  customDomain: null,
  edgeSwitchedAt: null,
});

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

export function resetEdgeStorefrontRoutingCacheForTests(): void {
  edgeRoutingCache.clear();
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

  return await edgeRoutingInFlight.run(slug, async () => {
    try {
      const { data, error } = await createPublicClient({
        clientInfo: 'baci-edge-routing-resolver',
      }).rpc('resolve_storefront_edge_routing', { p_slug: slug });

      if (error) {
        return setCachedRoutingState(
          slug,
          LOOKUP_FAILED_STATE,
          EDGE_ROUTING_FAILURE_TTL_MS
        );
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

      return setCachedRoutingState(slug, value, EDGE_ROUTING_CACHE_TTL_MS);
    } catch {
      return setCachedRoutingState(
        slug,
        LOOKUP_FAILED_STATE,
        EDGE_ROUTING_FAILURE_TTL_MS
      );
    }
  });
}

function hasVerifiedEdgeProxyToken(request: NextRequest): boolean {
  const secret = process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim() ?? '';
  if (secret.length < 32) return false;
  const provided = request.headers.get('x-baci-edge-proxy-token') ?? '';
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildReversibleEdgeStorefrontRedirect(options: {
  request: NextRequest;
  subdomain: string;
  pathname: string;
  customDomain: string | null;
  edgeEnabled: boolean;
  lookupFailed?: boolean;
  isMachineOrSitemapPath: boolean;
}): NextResponse | null {
  const {
    request,
    subdomain,
    pathname,
    customDomain,
    edgeEnabled,
    lookupFailed = false,
    isMachineOrSitemapPath,
  } = options;

  if (!edgeEnabled && !lookupFailed) {
    if (!customDomain) return null;
    return NextResponse.redirect(
      `https://${customDomain}${pathname}${request.nextUrl.search}`,
      301
    );
  }

  // Never redirect Row 4 platform-delegated paths, machine-readable endpoints, or verified edge proxies into a loop.
  if (
    isEdgeDelegatedPlatformPath(pathname) ||
    isMachineOrSitemapPath ||
    hasVerifiedEdgeProxyToken(request)
  ) {
    return null;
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
  return response;
}
