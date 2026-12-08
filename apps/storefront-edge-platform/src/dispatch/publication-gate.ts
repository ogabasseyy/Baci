import { validateSupabaseRpcOrigin } from '../outbound/supabase-rpc';
import type {
  StorefrontHostLookup,
  TenantEdgeDescriptor,
} from './tenant-routing';

export type EdgeServingAuthorityResult =
  | { state: 'active' }
  | { state: 'unpublished' }
  | { state: 'unavailable' }
  | {
      state: 'disabled';
      activeCustomDomain: string | null;
      resolvedMerchantSlug?: string | null;
    };

interface RoutingRpcRow {
  custom_domain?: unknown;
  edge_enabled?: unknown;
  active_domains?: unknown;
  merchant_slug?: unknown;
  is_published?: unknown;
}

export const EDGE_SERVING_CACHE_TTL_SECONDS = 5;

/**
 * Enforces database publication and edge-enablement authority on both production
 * and preview requests within a bounded `EDGE_SERVING_CACHE_TTL_SECONDS` (5s)
 * per-colo Cache API window without relying solely on R2 descriptor deletion.
 *
 * Accepted availability vs. revocation posture: this gate intentionally fails
 * closed (`unavailable` -> governed HTTP 502) and NEVER serves expired (`> 5s`)
 * Cache API entries stale-if-error when Supabase config is absent or the live
 * routing RPC fails, ensuring unpublished/suspended storefronts, revoked previews,
 * and released custom domains cannot remain live beyond the 5s window.
 */
export async function verifyProductionEdgeServingState(options: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  tenant: TenantEdgeDescriptor;
  lookup: StorefrontHostLookup;
  signal: AbortSignal;
  ctx?: { waitUntil(promise: Promise<unknown>): void };
}): Promise<EdgeServingAuthorityResult> {
  const { supabaseUrl, supabaseAnonKey, tenant, lookup, signal, ctx } = options;
  if (!supabaseUrl?.trim() || !supabaseAnonKey?.trim()) {
    return { state: 'unavailable' };
  }
  let canonicalSupabaseOrigin: string;
  try {
    canonicalSupabaseOrigin = validateSupabaseRpcOrigin(supabaseUrl.trim());
  } catch {
    return { state: 'unavailable' };
  }
  const isPreview = lookup.hostKind === 'preview';
  if (isPreview && typeof tenant.requirePublishedState !== 'boolean') {
    return { state: 'unpublished' };
  }

  const cache =
    typeof caches !== 'undefined' && 'default' in caches
      ? (caches as CacheStorage & { default?: Cache }).default
      : undefined;
  const cacheUrl = isPreview
    ? `https://cache.baci.internal/preview-gate/v1/${encodeURIComponent(tenant.merchantId)}/${encodeURIComponent(tenant.merchantSlug)}/${encodeURIComponent(tenant.buildDigest)}`
    : `https://cache.baci.internal/prod-gate/v1/${encodeURIComponent(tenant.merchantId)}/${encodeURIComponent(tenant.merchantSlug)}`;
  const cacheReq = new Request(cacheUrl, { method: 'GET' });

  let rows: unknown = null;
  let hasCachedRows = false;
  const ttlMs = EDGE_SERVING_CACHE_TTL_SECONDS * 1_000;
  if (cache) {
    try {
      const cached = await cache.match(cacheReq);
      if (cached) {
        const parsed = (await cached.json()) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const rec = parsed as Record<string, unknown>;
          if (typeof rec.cachedAtMs === 'number' && 'rows' in rec) {
            const ageMs = Date.now() - rec.cachedAtMs;
            if (ageMs >= 0 && ageMs <= ttlMs) {
              rows = rec.rows;
              hasCachedRows = true;
            }
          }
        }
      }
    } catch {
      // Corrupt cache entry or transient Cache API error falls through to live RPC check.
    }
  }
  if (!hasCachedRows) {
    try {
      const rpcPath = isPreview
        ? '/rest/v1/rpc/resolve_storefront_preview_routing'
        : '/rest/v1/rpc/resolve_storefront_edge_routing';
      const rpcBody = isPreview
        ? {
            p_merchant_id: tenant.merchantId,
            p_slug: tenant.merchantSlug,
            p_build_digest: tenant.buildDigest,
          }
        : { p_slug: tenant.merchantSlug, p_merchant_id: tenant.merchantId };
      const rpcUrl = new URL(rpcPath, canonicalSupabaseOrigin);
      const res = await fetch(rpcUrl.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: supabaseAnonKey,
          authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify(rpcBody),
        signal,
      });
      if (!res.ok) {
        await res.body?.cancel();
        return { state: 'unavailable' };
      }
      rows = await res.json();
      if (cache) {
        const putPromise = cache.put(
          cacheReq,
          new Response(JSON.stringify({ cachedAtMs: Date.now(), rows }), {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': `public, max-age=${EDGE_SERVING_CACHE_TTL_SECONDS}`,
            },
          })
        );
        if (ctx) ctx.waitUntil(putPromise);
        else await putPromise;
      }
    } catch {
      return { state: 'unavailable' };
    }
  }

  const row = (Array.isArray(rows) ? rows[0] : rows) as
    | RoutingRpcRow
    | undefined;
  if (!row || typeof row !== 'object') {
    return { state: 'unpublished' };
  }
  const resolvedMerchantSlug =
    typeof row.merchant_slug === 'string' && row.merchant_slug.trim().length > 0
      ? row.merchant_slug.trim().toLowerCase()
      : null;
  if (isPreview) {
    const slugMismatch =
      resolvedMerchantSlug !== null &&
      resolvedMerchantSlug !== tenant.merchantSlug;
    if (
      slugMismatch ||
      (tenant.requirePublishedState === true && row.is_published !== true)
    ) {
      return { state: 'unpublished' };
    }
    return { state: 'active' };
  }
  const activeCustomDomain =
    typeof row.custom_domain === 'string' && row.custom_domain.trim().length > 0
      ? row.custom_domain.trim().toLowerCase()
      : null;
  const activeDomains = Array.isArray(row.active_domains)
    ? row.active_domains
        .filter(
          (d): d is string => typeof d === 'string' && d.trim().length > 0
        )
        .map((d) => d.trim().toLowerCase())
    : activeCustomDomain
      ? [activeCustomDomain]
      : [];
  if (
    lookup.hostKind === 'custom-domain' &&
    !activeDomains.includes(lookup.hostname)
  ) {
    return { state: 'unpublished' };
  }
  const slugChangedSinceRelease =
    resolvedMerchantSlug !== null &&
    resolvedMerchantSlug !== tenant.merchantSlug;
  return row.edge_enabled === true && !slugChangedSinceRelease
    ? { state: 'active' }
    : {
        state: 'disabled',
        activeCustomDomain,
        ...(resolvedMerchantSlug ? { resolvedMerchantSlug } : {}),
      };
}
