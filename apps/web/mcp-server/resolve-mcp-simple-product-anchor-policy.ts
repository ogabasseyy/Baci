import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveSerializedAnchorStock } from '../src/lib/serialized-anchor-stock';

export interface SimpleAnchorProductCandidate {
  id: string;
  status?: string | null;
  has_variants: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
}

/**
 * Resolves simple-product serialized anchor policies for MCP detail payloads.
 *
 * Mirrors `applySearchSerializedAnchorSummaries`: because
 * `get_mcp_search_serialized_anchor_policies` filters out `'off'` outcomes and
 * restricts rows to active products of published/platform-admin merchants,
 * RPC absence proves an `'off'` override ONLY when BOTH `product.status === 'active'`
 * AND `verifiedPublishedMerchant === true`.
 */
export async function resolveMcpSimpleProductAnchorPolicy<
  T extends SimpleAnchorProductCandidate,
>({
  product,
  supabase,
  merchantId,
  verifiedPublishedMerchant = false,
}: {
  product: T;
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantId: string;
  verifiedPublishedMerchant?: boolean;
}): Promise<{ product: T; lookupFailed: boolean }> {
  if (
    product.has_variants ||
    product.available_units != null ||
    (typeof product.effective_policy === 'string' &&
      product.effective_policy.trim().length > 0)
  ) {
    return { product, lookupFailed: false };
  }

  const hadSerializedParentPolicy =
    product.inventory_tracking_policy === 'serialized_strict' ||
    product.inventory_tracking_policy === 'serialized_then_unlimited';
  const hasVerifiedActiveProvenance =
    verifiedPublishedMerchant &&
    typeof product.status === 'string' &&
    product.status.trim().toLowerCase() === 'active';

  const anchors = await resolveSerializedAnchorStock({
    supabase,
    merchantId,
    productIds: [product.id],
  });
  if (anchors.failed) {
    return { product, lookupFailed: true };
  }

  const projection = anchors.projections.get(product.id.toLowerCase());
  if (!projection) {
    return {
      product:
        hadSerializedParentPolicy && hasVerifiedActiveProvenance
          ? { ...product, effective_policy: 'off' }
          : product,
      lookupFailed: false,
    };
  }

  return {
    product: {
      ...product,
      effective_policy: projection.manageStock
        ? 'serialized_strict'
        : 'serialized_then_unlimited',
      available_units: projection.stockQuantity,
    },
    lookupFailed: false,
  };
}
