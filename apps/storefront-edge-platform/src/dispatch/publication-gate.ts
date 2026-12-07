import type {
  StorefrontHostLookup,
  TenantEdgeDescriptor,
} from './tenant-routing';

export type EdgeServingAuthorityState =
  | 'active'
  | 'unpublished'
  | 'disabled'
  | 'unavailable';

interface RoutingRpcRow {
  custom_domain?: unknown;
  edge_enabled?: unknown;
}

/**
 * Enforces database publication and edge-enablement authority on production
 * requests so unpublishing a store via `/api/merchant/publish` or toggling off
 * `custom_storefront_edge_enabled` takes effect on `<slug>.mybaci.store` and
 * custom domains without relying solely on R2 descriptor deletion.
 */
export async function verifyProductionEdgeServingState(options: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  hasInlineManifest: boolean;
  tenant: TenantEdgeDescriptor;
  lookup: StorefrontHostLookup;
  signal: AbortSignal;
  ctx?: { waitUntil(promise: Promise<unknown>): void };
}): Promise<EdgeServingAuthorityState> {
  const {
    supabaseUrl,
    supabaseAnonKey,
    hasInlineManifest,
    tenant,
    lookup,
    signal,
    ctx,
  } = options;
  if (lookup.hostKind === 'preview') return 'active';
  if (hasInlineManifest && !supabaseAnonKey) return 'active';
  if (!supabaseUrl || !supabaseAnonKey) return 'unavailable';

  const cache =
    typeof caches !== 'undefined' && 'default' in caches
      ? (caches as CacheStorage & { default?: Cache }).default
      : undefined;
  const cacheReq = new Request(
    `https://cache.baci.internal/edge-serving/${encodeURIComponent(tenant.merchantSlug)}`,
    { method: 'GET' }
  );

  let rows: unknown = null;
  const cached = cache ? await cache.match(cacheReq) : undefined;
  if (cached) {
    rows = await cached.json();
  } else {
    try {
      const rpcUrl = new URL(
        '/rest/v1/rpc/resolve_storefront_edge_routing',
        supabaseUrl
      );
      const res = await fetch(rpcUrl.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: supabaseAnonKey,
          authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ p_slug: tenant.merchantSlug }),
        signal,
      });
      if (!res.ok) {
        await res.body?.cancel();
        return 'unavailable';
      }
      rows = await res.json();
      if (cache) {
        const putPromise = cache.put(
          cacheReq,
          new Response(JSON.stringify(rows), {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'public, max-age=15',
            },
          })
        );
        if (ctx) ctx.waitUntil(putPromise);
        else await putPromise;
      }
    } catch {
      return 'unavailable';
    }
  }

  const row = (Array.isArray(rows) ? rows[0] : rows) as
    | RoutingRpcRow
    | undefined;
  if (!row || typeof row !== 'object') {
    return 'unpublished';
  }
  if (lookup.hostKind === 'custom-domain') {
    const activeDom =
      typeof row.custom_domain === 'string'
        ? row.custom_domain.trim().toLowerCase()
        : '';
    if (activeDom !== lookup.hostname) {
      return 'unpublished';
    }
  }
  return row.edge_enabled === true ? 'active' : 'disabled';
}
