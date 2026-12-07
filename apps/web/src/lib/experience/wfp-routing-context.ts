import type { SupabaseClient } from '@supabase/supabase-js';

export interface ResolvedBrokerRoutingContext {
  effectiveDomain: string | null;
  previousR2Domain: string | null;
  pendingSupersededDomains: readonly string[];
  effectiveSwitchedAt: string | null;
}

export function normalizeBrokerIsoTimestamp(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Resolves existing R2 + database custom-domain routing state, enforces
 * authoritative `merchantId <-> merchantSlug` ownership against `public.merchants`
 * (and any prior R2 descriptor), retains `previousR2Domain` separately from `rpcDom`,
 * and enforces custom-domain ownership before writing or deleting any routing key.
 */
export async function resolveAndVerifyBrokerRoutingContext(options: {
  slugKey: string;
  merchantId: string;
  merchantSlug: string;
  requestedDomain: string | null | undefined;
  requestedSwitchedAt: string | null | undefined;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  supabase: SupabaseClient;
}): Promise<ResolvedBrokerRoutingContext> {
  const normalizedMerchantId = options.merchantId.trim().toLowerCase();
  const normalizedSlug = options.merchantSlug.trim().toLowerCase();

  // Authoritative merchantId <-> merchantSlug ownership gate on RLS-scoped client
  const merchantRes = await options.supabase
    .from('merchants')
    .select('id, slug')
    .eq('id', options.merchantId)
    .maybeSingle();
  if (merchantRes.error || !merchantRes.data) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }
  const ownedRow = merchantRes.data as { id?: unknown; slug?: unknown };
  const ownedId =
    typeof ownedRow.id === 'string' ? ownedRow.id.trim().toLowerCase() : '';
  const ownedSlug =
    typeof ownedRow.slug === 'string' ? ownedRow.slug.trim().toLowerCase() : '';
  if (ownedId !== normalizedMerchantId || ownedSlug !== normalizedSlug) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }

  const dec = new TextDecoder();
  let r2Ctx: {
    customDomain: string | null;
    pendingSupersededDomains: string[];
    edgeSwitchedAt: string | null;
  } | null = null;

  if (options.getR2Object) {
    const bytes = await options.getR2Object(options.slugKey);
    if (bytes === null) {
      r2Ctx = {
        customDomain: null,
        pendingSupersededDomains: [],
        edgeSwitchedAt: null,
      };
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
      if (
        typeof rec.merchantId === 'string' &&
        rec.merchantId.trim().toLowerCase() !== normalizedMerchantId
      ) {
        throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
      }
      const rawDom =
        typeof rec.customDomain === 'string'
          ? rec.customDomain.trim().toLowerCase()
          : '';
      const rawPending = Array.isArray(rec.pendingSupersededDomains)
        ? rec.pendingSupersededDomains
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean)
        : [];
      r2Ctx = {
        customDomain: rawDom || null,
        pendingSupersededDomains: rawPending,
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
      { p_slug: normalizedSlug }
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

  if (hasRpc) {
    if (effectiveDomain !== rpcDom) {
      throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
    }
  } else if (effectiveDomain !== null) {
    throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
  }

  const effectiveSwitchedAt =
    options.requestedSwitchedAt !== undefined
      ? normalizeBrokerIsoTimestamp(options.requestedSwitchedAt)
      : (rpcSwitchedAt ?? r2Ctx?.edgeSwitchedAt ?? null);

  return {
    effectiveDomain,
    previousR2Domain: r2Ctx?.customDomain ?? null,
    pendingSupersededDomains: r2Ctx?.pendingSupersededDomains ?? [],
    effectiveSwitchedAt,
  };
}
