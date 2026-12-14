import type { CartItemIdentity } from '@baci/shared/cart';
import type { CartProduct } from './cart-product-for-line';
export function needsCartProduct(
  item: CartItemIdentity,
  product?: CartProduct
) {
  return (
    !product ||
    (Boolean(item.variantId || (item.options?.color ?? item.options?.colour)) &&
      !product.cartImageResolved &&
      (!product.cartImageRetryAt || product.cartImageRetryAt <= Date.now()))
  );
}
