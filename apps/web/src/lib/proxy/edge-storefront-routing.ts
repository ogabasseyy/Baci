import { type NextRequest, NextResponse } from 'next/server';
import { getBlogPreviewSecret } from '@/env';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  verifyMerchantBlogDraftCookie,
} from '@/lib/blog-preview-token';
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
  rpcBypassed?: boolean;
  forceTemporaryRedirect?: boolean;
}

interface RoutingCacheEntry {
  value: EdgeStorefrontRoutingState;
  expiresAt: number;
}

const EDGE_ROUTING_CACHE_TTL_MS = 5_000;
const EDGE_ROUTING_FAILURE_TTL_MS = 5_000;
const MAX_EDGE_ROUTING_CACHE = 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ISOLATED_STORE_ROOT =
  process.env.NEXT_PUBLIC_ISOLATED_STORE_DOMAIN || 'mybaci.store';
const BARE_CUSTOM_HOSTNAME_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_LITERAL_RE = /^\d+(?:\.\d+){3}$/;

export function normalizeBareCustomHostname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase();
  return host &&
    BARE_CUSTOM_HOSTNAME_RE.test(host) &&
    !IPV4_LITERAL_RE.test(host)
    ? host
    : null;
}

// Must match Dispatch Worker ROW4_COMMERCE_SEGMENTS so platform-delegated routes never 307-loop.
export const EDGE_DELEGATED_PLATFORM_SEGMENTS: ReadonlySet<string> = new Set(
  'checkout order-success track-order gift-cards wallet wishlist account my-account delete-account receipts imei-check member-status quiz repair repairs reviews santa-savings swap unlock-orders storefront'.split(
    ' '
  )
);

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
const RPC_BYPASSED_STATE: EdgeStorefrontRoutingState = Object.freeze({
  ...DEFAULT_DISABLED_STATE,
  rpcBypassed: true,
});
// Never carry forward an expired cached customDomain onto LOOKUP_FAILED_STATE; fail open on `<slug>.usebaci.com` during an RPC outage.
const LOOKUP_FAILED_STATE: EdgeStorefrontRoutingState = Object.freeze({
  ...DEFAULT_DISABLED_STATE,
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
  for (const k of edgeRoutingCache.keys()) {
    if (k.endsWith(`:${slug}`)) edgeRoutingCache.delete(k);
  }
  edgeRoutingEpochBySlug.set(slug, (edgeRoutingEpochBySlug.get(slug) ?? 0) + 1);
}

export function resetEdgeStorefrontRoutingCacheForTests(): void {
  edgeRoutingCache.clear();
  edgeRoutingEpochBySlug.clear();
}

export async function getEdgeStorefrontRoutingForSlug(
  merchantSlug: string
): Promise<EdgeStorefrontRoutingState> {
  const slug = merchantSlug.trim().toLowerCase();
  if (!slug) return RPC_BYPASSED_STATE;
  const rawFlag =
    process.env.STOREFRONT_EDGE_ROUTING_ENABLED?.trim().toLowerCase();
  const routingFlagEnabled = rawFlag === 'true';
  const killSwitchExplicit =
    rawFlag !== undefined && rawFlag !== '' && rawFlag !== 'true';
  const cacheKey = `${rawFlag ?? ''}:${slug}`;

  const cached = edgeRoutingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const epochAtStart = edgeRoutingEpochBySlug.get(slug) ?? 0;
  const cacheIfCurrent = (value: EdgeStorefrontRoutingState, ttlMs: number) =>
    (edgeRoutingEpochBySlug.get(slug) ?? 0) === epochAtStart
      ? setCachedRoutingState(cacheKey, value, ttlMs)
      : value;
  const bypassState: EdgeStorefrontRoutingState = killSwitchExplicit
    ? { ...RPC_BYPASSED_STATE, forceTemporaryRedirect: true }
    : RPC_BYPASSED_STATE;

  return await edgeRoutingInFlight.run(
    `${cacheKey}:${epochAtStart}`,
    async () => {
      const handleBypassOrFailure = () =>
        routingFlagEnabled
          ? cacheIfCurrent(LOOKUP_FAILED_STATE, EDGE_ROUTING_FAILURE_TTL_MS)
          : killSwitchExplicit
            ? cacheIfCurrent(bypassState, EDGE_ROUTING_FAILURE_TTL_MS)
            : RPC_BYPASSED_STATE;
      try {
        const client = createPublicClient({
          clientInfo: 'baci-edge-routing-resolver',
        });
        if (typeof client?.rpc !== 'function') return handleBypassOrFailure();
        const { data, error } = await client.rpc(
          'resolve_storefront_edge_routing',
          { p_slug: slug }
        );
        if (error) return handleBypassOrFailure();
        const row = (Array.isArray(data) ? data[0] : data) as
          | {
              custom_domain?: unknown;
              edge_switched_at?: unknown;
              edge_enabled?: unknown;
            }
          | undefined;
        if (!row || typeof row !== 'object') {
          return routingFlagEnabled
            ? cacheIfCurrent(DEFAULT_DISABLED_STATE, EDGE_ROUTING_CACHE_TTL_MS)
            : bypassState;
        }
        const hasRawDomain =
          typeof row.custom_domain === 'string' &&
          row.custom_domain.trim().length > 0;
        const customDomain = normalizeBareCustomHostname(row.custom_domain);
        const invalidCustomDomain = hasRawDomain && customDomain === null;
        const edgeSwitchedAt =
          typeof row.edge_switched_at === 'string'
            ? row.edge_switched_at
            : null;
        if (invalidCustomDomain) {
          return cacheIfCurrent(
            { edgeEnabled: false, customDomain: null, edgeSwitchedAt },
            EDGE_ROUTING_CACHE_TTL_MS
          );
        }
        if (!routingFlagEnabled) {
          return cacheIfCurrent(
            edgeSwitchedAt || killSwitchExplicit
              ? {
                  edgeEnabled: false,
                  customDomain,
                  edgeSwitchedAt,
                  ...(customDomain === null ? { rpcBypassed: true } : {}),
                  ...(killSwitchExplicit
                    ? { forceTemporaryRedirect: true }
                    : {}),
                }
              : bypassState,
            EDGE_ROUTING_CACHE_TTL_MS
          );
        }
        return cacheIfCurrent(
          {
            edgeEnabled: Boolean(row.edge_enabled),
            customDomain,
            edgeSwitchedAt,
          },
          EDGE_ROUTING_CACHE_TTL_MS
        );
      } catch {
        return handleBypassOrFailure();
      }
    }
  );
}

export function buildReversibleEdgeStorefrontRedirect(options: {
  request: NextRequest;
  subdomain: string;
  pathname: string;
  customDomain: string | null;
  edgeEnabled: boolean;
  edgeSwitchedAt?: string | null;
  lookupFailed?: boolean;
  forceTemporaryRedirect?: boolean;
  isMachineOrSitemapPath: boolean;
}): NextResponse | null {
  const { request, subdomain, pathname, customDomain, edgeEnabled } = options;
  const edgeSwitchedAt = options.edgeSwitchedAt ?? null;
  const lookupFailed = options.lookupFailed ?? false;
  const forceTemporaryRedirect = options.forceTemporaryRedirect ?? false;
  const hasDraftCookie = Boolean(
    request.cookies.get('__prerender_bypass')?.value?.length ||
      request.cookies.get('__next_preview_data')?.value?.length
  );
  const hasVerifiedDraft =
    hasDraftCookie &&
    verifyMerchantBlogDraftCookie({
      cookieValue: request.cookies.get(BLOG_DRAFT_SESSION_COOKIE_NAME)?.value,
      secret: getBlogPreviewSecret(),
      expectedMerchantSlug: subdomain,
    }) !== null;

  if (
    hasVerifiedEdgeProxyToken(request) ||
    hasVerifiedDraft ||
    isEdgeDelegatedPlatformPath(pathname) ||
    options.isMachineOrSitemapPath
  ) {
    return null;
  }

  const hasProvidedDomain =
    typeof customDomain === 'string' && customDomain.length > 0;
  const safeCustomDomain = normalizeBareCustomHostname(customDomain);
  if (hasProvidedDomain && !safeCustomDomain) return null;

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
    if (!safeCustomDomain) return null;
    const hasHistory = Boolean(edgeSwitchedAt) || forceTemporaryRedirect;
    const legacy = NextResponse.redirect(
      `https://${safeCustomDomain}${pathname}${request.nextUrl.search}`,
      hasHistory ? 307 : 301
    );
    if (hasHistory) legacy.headers.set('cache-control', 'private, no-store');
    return legacy;
  }

  if (!edgeEnabled) return null;

  const targetHost = safeCustomDomain || `${subdomain}.${ISOLATED_STORE_ROOT}`;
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
      // Omit "storage"/"cookies" so guest checkout localStorage ("baci-cart") on `<slug>.usebaci.com` is preserved.
      response.headers.set('clear-site-data', '"cache", "executionContexts"');
    }
  }
  return response;
}
