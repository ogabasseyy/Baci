import type { SupabaseClient } from '@supabase/supabase-js';
import { fastCatalogVariantRowSchema } from '@/schemas/fast-catalog';
import type { FastCatalogVariant } from './fast-catalog-eligibility';

// IDs must come from the active rows of the authenticated storefront.
// An unavailable inventory source cannot establish a negative result.
export async function readChatCatalogVariants(
  supabase: Pick<SupabaseClient, 'rpc'>,
  variantIds: string[]
): Promise<FastCatalogVariant[]> {
  if (!variantIds.length) return [];
  const { count, data, error } = await supabase.rpc(
    'get_storefront_product_variants',
    { p_product_ids: variantIds },
    { count: 'exact' }
  );
  if (error || !Array.isArray(data))
    throw new Error('Catalog options unavailable');
  // PostgREST can return a successful, capped subset. Compare with the
  // total from the same read, never infer completeness from a page size.
  if (count !== data.length) throw new Error('Catalog options incomplete');
  // Availability is an assertion about a complete inventory snapshot.
  // Dropping even one malformed SKU can change that assertion.
  const variants = fastCatalogVariantRowSchema.array().safeParse(data);
  if (!variants.success) throw new Error('Catalog options invalid');
  return variants.data;
}
