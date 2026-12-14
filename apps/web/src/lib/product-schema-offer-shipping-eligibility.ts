import { isExplicitlyTrackedVariantStock } from '@/lib/is-explicitly-tracked-variant-stock';
import { isPublicVariantPurchasable } from '@/lib/is-public-variant-purchasable';
import { getProductStockBucket } from '@/lib/product-stock';
import type { Product } from '@/lib/products';

function resolveChildStockQuantity(
  product: Product,
  stockQuantity: number | string | null | undefined
): number | string | null | undefined {
  return stockQuantity ?? product.stock_quantity ?? product.stock;
}

/**
 * Single source of truth for which product/variant/condition `Offer` nodes in
 * structured data and PDP configuration tables are purchasable (`InStock`) and
 * whether their stock is verified (`in_stock` / `low_stock`) vs untracked.
 */
export const productSchemaOfferShippingEligibility = {
  isVariantOfferEligible(
    product: Product,
    variant: NonNullable<Product['variants']>[number]
  ): boolean {
    if (isExplicitlyTrackedVariantStock(variant)) {
      return isPublicVariantPurchasable(product, variant);
    }
    return (
      getProductStockBucket({
        manage_stock: product.manage_stock,
        stock_quantity: resolveChildStockQuantity(
          product,
          variant.stock_quantity
        ),
      }) !== 'out_of_stock'
    );
  },

  isVariantVerifiedInStock(
    product: Product,
    variant: NonNullable<Product['variants']>[number]
  ): boolean {
    if (isExplicitlyTrackedVariantStock(variant)) {
      return isPublicVariantPurchasable(product, variant);
    }
    const bucket = getProductStockBucket({
      manage_stock: product.manage_stock,
      stock_quantity: resolveChildStockQuantity(
        product,
        variant.stock_quantity
      ),
    });
    return bucket === 'in_stock' || bucket === 'low_stock';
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
        stock_quantity: resolveChildStockQuantity(
          product,
          offer.stock_quantity
        ),
      }) !== 'out_of_stock'
    );
  },

  isConditionOfferVerifiedInStock(
    product: Product,
    offer: NonNullable<Product['offers']>[number]
  ): boolean {
    if (
      !productSchemaOfferShippingEligibility.isConditionOfferEligible(
        product,
        offer
      )
    ) {
      return false;
    }
    const bucket = getProductStockBucket({
      manage_stock: product.manage_stock,
      stock_quantity: resolveChildStockQuantity(product, offer.stock_quantity),
    });
    return bucket === 'in_stock' || bucket === 'low_stock';
  },

  isBaseProductOfferEligible(product: Product): boolean {
    return getProductStockBucket(product) !== 'out_of_stock';
  },
};
