import type { SupabaseClient } from '@supabase/supabase-js';

export interface ResolvedBrokerRoutingContext {
  effectiveDomain: string | null;
  previousR2Domain: string | null;
  effectiveSwitchedAt: string | null;
}

export function normalizeBrokerIsoTimestamp(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Resolves existing R2 + database custom-domain routing state while retaining
 * `previousR2Domain` separately from `rpcDom` so domain switches reflected in
 * Supabase prior to promotion still retire the superseded R2 key. Also enforces
 * authoritative custom-domain ownership before writing any `routing/domains/*` key.
 */
export async function resolveAndVerifyBrokerRoutingContext(options: {
  slugKey: string;
  merchantSlug: string;
  requestedDomain: string | null | undefined;
  requestedSwitchedAt: string | null | undefined;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  supabase: SupabaseClient;
}): Promise<ResolvedBrokerRoutingContext> {
  const dec = new TextDecoder();
  let r2Ctx: {
    customDomain: string | null;
    edgeSwitchedAt: string | null;
  } | null = null;

  if (options.getR2Object) {
    const bytes = await options.getR2Object(options.slugKey);
    if (bytes === null) {
      r2Ctx = { customDomain: null, edgeSwitchedAt: null };
    } else {
      let root: unknown;
      try {
        root = JSON.parse(dec.decode(bytes));
      } catch {
        throw new Error('WFP_CORRUPT_R2_ROUTING_DESCRIPTOR');
      }
      if (!root || typeof root !== 'object' || Array.isArray(root)) {
        throw new Error('WFP_CORRUPT_R2_ROUTING_DESCRIPTOR');
      }
      const rec = root as Record<string, unknown>;
      const rawDom =
        typeof rec.customDomain === 'string'
          ? rec.customDomain.trim().toLowerCase()
          : '';
      r2Ctx = {
        customDomain: rawDom || null,
        edgeSwitchedAt: normalizeBrokerIsoTimestamp(rec.edgeSwitchedAt),
      };
    }
  }

  const normalizedRequested =
    options.requestedDomain !== undefined
      ? options.requestedDomain?.trim().toLowerCase() || null
      : undefined;

  let rpcDom: string | null = null;
  let rpcSwitchedAt: string | null = null;
  let hasRpc = false;

  if (typeof options.supabase.rpc === 'function') {
    hasRpc = true;
    const { data, error } = await options.supabase.rpc(
      'resolve_storefront_edge_routing',
      { p_slug: options.merchantSlug }
    );
    if (error) throw new Error('WFP_CUSTOM_DOMAIN_LOOKUP_FAILED');
    const row = (Array.isArray(data) ? data[0] : data) as Record<
      string,
      unknown
    > | null;
    const rawRpcDom =
      typeof row?.custom_domain === 'string'
        ? row.custom_domain.trim().toLowerCase()
        : '';
    rpcDom = rawRpcDom || null;
    rpcSwitchedAt = normalizeBrokerIsoTimestamp(row?.edge_switched_at);
  } else if (!r2Ctx) {
    throw new Error('WFP_CUSTOM_DOMAIN_LOOKUP_UNAVAILABLE');
  }

  const effectiveDomain =
    normalizedRequested !== undefined
      ? normalizedRequested
      : hasRpc
        ? rpcDom
        : (r2Ctx?.customDomain ?? null);

  // Authoritative custom-domain ownership gate: a non-null custom domain may only
  // be bound when verified against resolve_storefront_edge_routing (rpcDom).
  if (effectiveDomain !== null && (!hasRpc || rpcDom !== effectiveDomain)) {
    throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
  }

  const effectiveSwitchedAt =
    options.requestedSwitchedAt !== undefined
      ? normalizeBrokerIsoTimestamp(options.requestedSwitchedAt)
      : (rpcSwitchedAt ?? r2Ctx?.edgeSwitchedAt ?? null);

  return {
    effectiveDomain,
    previousR2Domain: r2Ctx?.customDomain ?? null,
    effectiveSwitchedAt,
  };
}
