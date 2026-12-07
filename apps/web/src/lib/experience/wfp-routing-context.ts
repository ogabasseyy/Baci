import type { SupabaseClient } from '@supabase/supabase-js';

export interface ResolvedBrokerRoutingContext {
  effectiveDomain: string | null;
  effectiveDomains: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains: readonly string[];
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
 * authoritative `actorUserId -> merchantId <-> merchantSlug` ownership against
 * the caller's RLS-scoped Supabase session + `public.merchants` (and any prior R2
 * descriptor), retains `previousR2Domain` separately from `rpcDom`, and enforces
 * custom-domain ownership before writing or deleting any routing key.
 * Callers MUST pass the authenticated actor's RLS-scoped Supabase client (never `service_role`).
 */
export async function resolveAndVerifyBrokerRoutingContext(options: {
  slugKey: string;
  actorUserId?: string;
  merchantId: string;
  merchantSlug: string;
  requestedDomain: string | null | undefined;
  requestedSwitchedAt: string | null | undefined;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  supabase: SupabaseClient;
}): Promise<ResolvedBrokerRoutingContext> {
  const normalizedMerchantId = options.merchantId.trim().toLowerCase();
  const normalizedSlug = options.merchantSlug.trim().toLowerCase();
  const normalizedActorId = options.actorUserId?.trim().toLowerCase() ?? null;

  if (
    normalizedActorId &&
    typeof options.supabase.auth?.getUser === 'function'
  ) {
    const authRes = await options.supabase.auth.getUser();
    const sessionUserId = authRes.data?.user?.id?.trim().toLowerCase() ?? '';
    if (
      authRes.error ||
      !sessionUserId ||
      sessionUserId !== normalizedActorId
    ) {
      throw new Error('WFP_ACTOR_SESSION_MISMATCH');
    }
  }

  // Authoritative actorUserId -> merchantId <-> merchantSlug ownership gate
  const merchantRes = await options.supabase
    .from('merchants')
    .select('id, slug, user_id')
    .eq('id', options.merchantId)
    .maybeSingle();
  if (merchantRes.error || !merchantRes.data) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }
  const ownedRow = merchantRes.data as {
    id?: unknown;
    slug?: unknown;
    user_id?: unknown;
  };
  const ownedId =
    typeof ownedRow.id === 'string' ? ownedRow.id.trim().toLowerCase() : '';
  const ownedSlug =
    typeof ownedRow.slug === 'string' ? ownedRow.slug.trim().toLowerCase() : '';
  const ownedUserId =
    typeof ownedRow.user_id === 'string'
      ? ownedRow.user_id.trim().toLowerCase()
      : null;
  if (
    ownedId !== normalizedMerchantId ||
    ownedSlug !== normalizedSlug ||
    (normalizedActorId &&
      ownedUserId !== null &&
      ownedUserId !== normalizedActorId)
  ) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }

  const dec = new TextDecoder();
  let r2Ctx: {
    customDomain: string | null;
    activeDomains: string[];
    pendingSupersededDomains: string[];
    edgeSwitchedAt: string | null;
  } | null = null;

  if (options.getR2Object) {
    const bytes = await options.getR2Object(options.slugKey);
    if (bytes === null) {
      r2Ctx = {
        customDomain: null,
        activeDomains: [],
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
      const rawActive = Array.isArray(rec.activeDomains)
        ? rec.activeDomains
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean)
        : [];
      const rawPending = Array.isArray(rec.pendingSupersededDomains)
        ? rec.pendingSupersededDomains
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean)
        : [];
      r2Ctx = {
        customDomain: rawDom || null,
        activeDomains: Array.from(
          new Set([...(rawDom ? [rawDom] : []), ...rawActive])
        ),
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
  let rpcDomains: string[] = [];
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
    const rawRpcActive = Array.isArray(row?.active_domains)
      ? row.active_domains
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      : [];
    rpcDomains = Array.from(
      new Set([...(rpcDom ? [rpcDom] : []), ...rawRpcActive])
    );
    if (!rpcDom && rpcDomains.length > 0) {
      rpcDom = rpcDomains[0] ?? null;
    }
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
    if (effectiveDomain === null) {
      if (rpcDomains.length > 0) {
        throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
      }
    } else if (!rpcDomains.includes(effectiveDomain)) {
      throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
    }
  } else if (
    effectiveDomain !== null ||
    normalizedRequested !== undefined ||
    (r2Ctx?.activeDomains.length ?? 0) > 0
  ) {
    throw new Error('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
  }

  const effectiveDomains = hasRpc
    ? Array.from(
        new Set([...(effectiveDomain ? [effectiveDomain] : []), ...rpcDomains])
      )
    : [];

  const effectiveSwitchedAt =
    options.requestedSwitchedAt !== undefined
      ? normalizeBrokerIsoTimestamp(options.requestedSwitchedAt)
      : (rpcSwitchedAt ?? r2Ctx?.edgeSwitchedAt ?? null);

  return {
    effectiveDomain,
    effectiveDomains,
    previousR2Domain: r2Ctx?.customDomain ?? null,
    previousR2Domains: r2Ctx?.activeDomains ?? [],
    pendingSupersededDomains: r2Ctx?.pendingSupersededDomains ?? [],
    effectiveSwitchedAt,
  };
}
