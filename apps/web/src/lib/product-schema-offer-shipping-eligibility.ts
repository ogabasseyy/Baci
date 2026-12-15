import { isExplicitlyTrackedVariantStock } from '@/lib/is-explicitly-tracked-variant-stock';
import { getProductStockBucket } from '@/lib/product-stock';
import type { Product } from '@/lib/products';
import { getProductSchemaAvailability } from './product-schema-availability';
import { getConditionOfferSchemaAvailability } from './product-schema-condition-offer-availability';
import { getVariantSchemaAvailability } from './product-schema-variant-availability';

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
    return (
      getVariantSchemaAvailability(product, variant) ===
      'https://schema.org/InStock'
    );
  },

  isVariantVerifiedInStock(
    product: Product,
    variant: NonNullable<Product['variants']>[number]
  ): boolean {
    if (
      !productSchemaOfferShippingEligibility.isVariantOfferEligible(
        product,
        variant
      )
    ) {
      return false;
    }
    if (isExplicitlyTrackedVariantStock(variant)) {
      return true;
    }
    const variantManageStock = (variant as { manage_stock?: boolean | null })
      .manage_stock;
    const bucket = getProductStockBucket({
      manage_stock: variantManageStock ?? product.manage_stock,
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
    return (
      getConditionOfferSchemaAvailability(
        product,
        offer as { status?: string | null; stock_quantity?: number | null }
      ) === 'https://schema.org/InStock'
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
    const offerManageStock = (offer as { manage_stock?: boolean | null })
      .manage_stock;
    const bucket = getProductStockBucket({
      manage_stock: offerManageStock ?? product.manage_stock,
      stock_quantity: resolveChildStockQuantity(product, offer.stock_quantity),
    });
    return bucket === 'in_stock' || bucket === 'low_stock';
  },

  isBaseProductOfferEligible(product: Product): boolean {
    return (
      getProductSchemaAvailability(product) === 'https://schema.org/InStock'
    );
  },
};
