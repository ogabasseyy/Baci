import type { CartItemIdentity } from '@baci/shared/cart';
import { catalogSelectionImage } from '@/lib/catalog-selection-image';
import type { VariantPhoto } from './fetch-cart-variant-photos';
export function lineImage(
  item: CartItemIdentity,
  photos: Map<string, VariantPhoto> | null,
  color_images?: unknown
) {
  const color = item.options?.color ?? item.options?.colour;
  const variant = item.variantId
    ? photos?.get(item.variantId.toLowerCase())
    : undefined;
  return catalogSelectionImage(
    variant?.product_id?.toLowerCase() === item.productId.toLowerCase()
      ? variant
      : undefined,
    color_images,
    color
  );
}
