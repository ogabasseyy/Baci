import type { SupabaseClient } from '@supabase/supabase-js';
import { fastCatalogVariantRowSchema } from '@/schemas/fast-catalog';
import type { FastCatalogVariant } from './fast-catalog-eligibility';

// IDs must come from the active rows of the authenticated storefront.
// Never publish a price or stock verdict from a partial option set.
export async function readChatCatalogVariants(
  supabase: Pick<SupabaseClient, 'rpc'>,
  productIds: string[]
): Promise<FastCatalogVariant[]> {
  if (!productIds.length) return [];
  const requested = new Set(productIds);
  const inventory = new Map<string, FastCatalogVariant>();
  // The RPC orders by product_id, created_at, id. Continue in that
  // order at the actual server cap, under the caller's existing deadline.
  const read = () =>
    supabase.rpc(
      'get_storefront_product_variants',
      { p_product_ids: productIds },
      { count: 'exact' }
    );
  let page = await read();
  const total = page.count;
  for (;;) {
    if (page.error || !Array.isArray(page.data))
      throw new Error('Catalog options unavailable');
    if (
      total === null ||
      !Number.isSafeInteger(total) ||
      page.count !== total ||
      (page.data.length === 0 && total !== 0) ||
      inventory.size + page.data.length > total
    )
      throw new Error('Catalog options incomplete');
    const rows = fastCatalogVariantRowSchema.array().safeParse(page.data);
    if (!rows.success) throw new Error('Catalog options invalid');
    for (const row of rows.data) {
      if (!requested.has(row.product_id) || inventory.has(row.id))
        throw new Error('Catalog options inconsistent');
      inventory.set(row.id, row);
    }
    if (inventory.size === total) return [...inventory.values()];
    const offset = inventory.size;
    page = await read().range(
      offset,
      Math.min(total, offset + rows.data.length) - 1
    );
  }
}
