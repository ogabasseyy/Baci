import { getProductStockBucket } from '@/lib/product-stock';
import type { Product } from '@/lib/products';
import { isVariantRowPurchasable } from './is-variant-row-purchasable';

/**
 * Single source of truth for which product/variant/condition `Offer` nodes in
 * structured data are purchasable (`InStock`) and therefore eligible to receive
 * `OfferShippingDetails` (and participate in uniform price/weight verification).
 * `OutOfStock` offers cannot be shipped or purchased, so excluding them from
 * all three layers keeps price bounds, weight uniformity, and emitted
 * `Offer.shippingDetails` 1-to-1 consistent.
 */
export const productSchemaOfferShippingEligibility = {
  isVariantOfferEligible(
    product: Product,
    variant: NonNullable<Product['variants']>[number]
  ): boolean {
    return (
      isVariantRowPurchasable(product, variant) &&
      getProductStockBucket({
        manage_stock: product.manage_stock,
        stock_quantity: variant.stock_quantity,
      }) !== 'out_of_stock'
    );
  },

  isConditionOfferEligible(
    product: Product,
    offer: NonNullable<Product['offers']>[number]
  ): boolean {
    const offerStatus = (offer as { status?: string | null }).status;
    if ((offerStatus ?? 'active') !== 'active') {
      return false;
    }
    return (
      getProductStockBucket({
        manage_stock: product.manage_stock,
        stock_quantity: offer.stock_quantity,
      }) !== 'out_of_stock'
    );
  },

  isBaseProductOfferEligible(product: Product): boolean {
    return getProductStockBucket(product) !== 'out_of_stock';
  },
};
