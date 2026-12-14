import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hasCatalogColorGallery } from '@/lib/catalog-selection-image';
import { isRecord } from './product-card-is-record';
import { projectChatwootProductCard } from './product-card-projection';

/** PDP snapshots can omit the colour gallery. Only read it for incomplete cards. */
export async function projectChatwootProductCardWithImages(
  client: SupabaseClient,
  input: Parameters<typeof projectChatwootProductCard>[0]
) {
  const projected = projectChatwootProductCard(input);
  const { product, merchantId } = input;
  if (
    !projected.ok ||
    !isRecord(product) ||
    typeof product.id !== 'string' ||
    product.merchant_id !== merchantId ||
    !projected.product.variants.some((v) => !v.image && v.attributes.color) ||
    hasCatalogColorGallery(product.color_images)
  )
    return projected;

  try {
    const { data, error } = await client
      .from('products')
      .select('color_images')
      .eq('merchant_id', merchantId)
      .eq('id', product.id)
      .eq('status', 'active')
      .abortSignal(AbortSignal.timeout(1000))
      .maybeSingle();
    if (error || !isRecord(data?.color_images)) return projected;
    return projectChatwootProductCard({
      ...input,
      product: { ...product, color_images: data.color_images },
    });
  } catch {
    // Optional media must never prevent a shopper from choosing a variant.
    return projected;
  }
}
