import type { CartItemIdentity } from '@baci/shared/cart';
import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { catalogSelectionImage } from '@/lib/catalog-selection-image';
import { isRecord } from '@/lib/chatwoot/product-card-is-record';
import { toImage } from '@/lib/chatwoot/product-card-to-image';
import type { VariantPhoto } from './fetch-cart-variant-photos';
export function lineImage(
  item: CartItemIdentity,
  photos: Map<string, VariantPhoto> | null,
  color_images?: unknown,
  parentImage?: string
) {
  const color = item.options?.color ?? item.options?.colour;
  const variant = item.variantId
    ? photos?.get(item.variantId.toLowerCase())
    : undefined;
  const exact =
    variant?.product_id?.toLowerCase() === item.productId.toLowerCase()
      ? variant
      : undefined;
  const image = catalogSelectionImage(exact, color_images, color);
  if (image || color || !isRecord(exact?.attributes)) return image;
  // Size- and storage-only variants can share the parent photo. An omitted
  // row, absent attributes, or any colour axis cannot establish this.
  if (
    Object.keys(exact.attributes).some(
      (axis) => canonicalizeCommerceVariantAxis(axis) === 'color'
    )
  )
    return;
  return toImage(parentImage);
}
