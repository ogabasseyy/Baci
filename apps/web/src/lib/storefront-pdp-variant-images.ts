import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorefrontDatabase } from '@/types/storefront-database';
import type { Json } from '@/types/supabase';
import { catalogSelectionImage } from './catalog-selection-image';
import { isRecord } from './chatwoot/product-card-is-record';

function variantColour(attributes: unknown) {
  if (!isRecord(attributes)) return;
  const colors = Object.entries(attributes).filter(
    ([axis]) => canonicalizeCommerceVariantAxis(axis) === 'color'
  );
  const value = colors[0]?.[1];
  return colors.length === 1 && typeof value === 'string'
    ? value.trim()
    : undefined;
}

/** Keep the bounded PDP payload. Only fill the selected photo field, never attach a raw gallery. */
export async function withPdpVariantImages(
  client: SupabaseClient<StorefrontDatabase>,
  merchantId: string,
  product: Record<string, Json>,
  deadline?: AbortSignal
): Promise<{ product: Record<string, Json>; mediaIncomplete?: true }> {
  const variants = product.product_variants;
  if (
    product.merchant_id !== merchantId ||
    product.status !== 'active' ||
    typeof product.id !== 'string' ||
    !Array.isArray(variants) ||
    !variants.length ||
    variants.length > 128
  )
    return { product };
  const missing = new Map<number, string>();
  const resolved = variants.map((v, index) => {
    if (!isRecord(v) || (v.product_id != null && v.product_id !== product.id))
      return v;
    const color = variantColour(v.attributes);
    if (!color) return v;
    const image = catalogSelectionImage(v, product.color_images, color);
    if (!image) missing.set(index, color);
    return image && image !== v.primary_image
      ? { ...v, primary_image: image }
      : v;
  });
  let mediaIncomplete = missing.size > 0;
  if (missing.size && !deadline?.aborted) {
    try {
      const query = client
        .from('products')
        .select('color_images')
        .eq('merchant_id', merchantId)
        .eq('id', product.id)
        .eq('status', 'active');
      // Budget decorative media within the remaining runtime deadline. During
      // bounded builds the public transport owns cancellation instead.
      const { data, error } = await (deadline
        ? query.abortSignal(
            AbortSignal.any([deadline, AbortSignal.timeout(1500)])
          )
        : query
      ).maybeSingle();
      if (!error && data) {
        mediaIncomplete = false;
        for (const [index, color] of missing) {
          const image = catalogSelectionImage(
            undefined,
            data.color_images,
            color
          );
          const variant = resolved[index];
          if (image && isRecord(variant))
            resolved[index] = { ...variant, primary_image: image };
        }
      }
    } catch {
      // A gallery outage cannot invalidate the merchant's price or availability.
    }
  }
  return {
    product: { ...product, product_variants: resolved },
    ...(mediaIncomplete ? { mediaIncomplete: true as const } : {}),
  };
}
