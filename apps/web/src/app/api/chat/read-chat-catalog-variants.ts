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
  const { data, error } = await supabase.rpc(
    'get_storefront_product_variants',
    { p_product_ids: variantIds }
  );
  if (error || !Array.isArray(data))
    throw new Error('Catalog options unavailable');
  const variants = data.flatMap((row) => {
    const parsed = fastCatalogVariantRowSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  if (data.length && !variants.length)
    throw new Error('Catalog options invalid');
  return variants;
}
