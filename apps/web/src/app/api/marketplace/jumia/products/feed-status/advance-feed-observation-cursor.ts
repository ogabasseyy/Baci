import type { SupabaseClient } from '@supabase/supabase-js';

// Bound each PostgREST URL even when old feeds cover many mapping IDs.
const IDS_PER_UPDATE = 100;

/** Return the still-pending receipt count at the cursor write, or null on error. */
export async function advanceFeedObservationCursor(
  supabase: SupabaseClient,
  scope: {
    merchantId: string;
    shopId: string;
    marketplaceKey: string;
    feedId: string;
    mappingIds: string[];
  }
): Promise<number | null> {
  const observedAt = new Date().toISOString();
  let held = 0;
  for (
    let start = 0;
    start < scope.mappingIds.length;
    start += IDS_PER_UPDATE
  ) {
    const { count, error } = await supabase
      .from('jumia_product_mappings')
      .update({ last_synced_at: observedAt }, { count: 'exact' })
      .eq('merchant_id', scope.merchantId)
      .eq('jumia_shop_id', scope.shopId)
      .eq('marketplace_key', scope.marketplaceKey)
      .eq('sync_status', 'pending')
      .eq('last_feed_id', scope.feedId)
      .in('id', scope.mappingIds.slice(start, start + IDS_PER_UPDATE));
    if (error || count === null) return null;
    held += count;
  }
  return held;
}
