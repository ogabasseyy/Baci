import type { Product } from '@/lib/products';
import type { CartItem } from './cart-types';
import { sameVariantImage } from './same-variant-image';

export function canAddVerifiedVariant(
  lines: readonly Pick<
    CartItem,
    'id' | 'variantId' | 'image' | 'price' | 'quantity'
  >[],
  product: Pick<Product, 'id' | 'image' | 'price' | 'manage_stock' | 'stock'>,
  variantId: string,
  quantity: number
): boolean {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
  let total = quantity;
  for (const line of lines) {
    if (line.id !== product.id || line.variantId !== variantId) continue;
    if (
      line.price !== product.price ||
      !sameVariantImage(line.image, product.image)
    )
      return false;
    total += line.quantity;
  }
  return (
    !product.manage_stock ||
    (Number.isSafeInteger(product.stock) && total <= product.stock)
  );
}
