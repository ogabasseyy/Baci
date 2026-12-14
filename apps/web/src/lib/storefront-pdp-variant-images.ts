import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorefrontDatabase } from '@/types/storefront-database';
import type { Json } from '@/types/supabase';
import { catalogColorKey } from './catalog-color-key';
import { catalogSelectionImage } from './catalog-selection-image';
import { isRecord } from './chatwoot/product-card-is-record';

function variantColour(attributes: unknown) {
  if (!isRecord(attributes)) return;
  const colors = new Set<string>();
  for (const [axis, value] of Object.entries(attributes)) {
    if (canonicalizeCommerceVariantAxis(axis) !== 'color') continue;
    const key = catalogColorKey(value);
    if (!key) return null;
    colors.add(key);
  }
  // null signals an ambiguous selection, undefined a non-colour variant.
  return colors.size > 1 ? null : colors.values().next().value;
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
  let ambiguous = false;
  const missing = new Map<number, string>();
  const resolved = variants.map((v, index) => {
    if (!isRecord(v) || v.product_id !== product.id) return v;
    const color = variantColour(v.attributes);
    if (color === null) {
      ambiguous = true;
      return { ...v, primary_image: null, images: [] };
    }
    if (!color) return v;
    const image = catalogSelectionImage(v, product.color_images, color);
    if (!image) missing.set(index, color);
    return image && image !== v.primary_image
      ? { ...v, primary_image: image }
      : v;
  });
  if (missing.size && !deadline?.aborted) {
    try {
      const query = client
        .from('products')
        .select('color_images')
        .eq('merchant_id', merchantId)
        .eq('id', product.id)
        .eq('status', 'active')
        .retry(false);
      // Budget decorative media within the remaining runtime deadline. During
      // bounded builds the public transport owns cancellation instead.
      const { data, error } = await (deadline
        ? query.abortSignal(
            AbortSignal.any([deadline, AbortSignal.timeout(1500)])
          )
        : query
      ).maybeSingle();
      if (!error && data) {
        for (const [index, color] of missing) {
          const image = catalogSelectionImage(
            undefined,
            data.color_images,
            color
          );
          const variant = resolved[index];
          if (image && isRecord(variant)) {
            resolved[index] = { ...variant, primary_image: image };
            missing.delete(index);
          }
        }
      }
    } catch {
      // A gallery outage cannot invalidate the merchant's price or availability.
    }
  }
  return {
    product: { ...product, product_variants: resolved },
    ...(ambiguous || missing.size > 0
      ? { mediaIncomplete: true as const }
      : {}),
  };
}
