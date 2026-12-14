import { filterDefaultAdvertisedVariants } from './default-advertised-variants';
import { isPublicVariantPurchasable } from './is-public-variant-purchasable';
import { getEffectiveStock } from './product-stock';

export interface ProductPriceSeoVariant {
  attributes?: Record<string, unknown> | null;
  inventory_tracking_policy?: string | null;
  price_override?: number | null;
  stock_quantity?: number | null;
}

export interface ProductPriceSeoOffer {
  price?: number | null;
  status?: string | null;
  stock_quantity?: number | null;
}

export interface ProductPriceSeoProduct {
  name: string;
  status?: string | null;
  category?: string | null;
  category_slug?: string | null;
  slug?: string | null;
  has_variants?: boolean | null;
  price?: number | null;
  base_price?: number | null;
  sale_price?: number | null;
  min_variant_price?: number | null;
  max_variant_price?: number | null;
  manage_stock?: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  stock?: number | null;
  stock_quantity?: number | null;
  variants?: Array<ProductPriceSeoVariant | null | undefined> | null;
  offers?: Array<ProductPriceSeoOffer | null | undefined> | null;
}

export interface ProductPriceRange {
  min: number;
  max: number;
  hasRange: boolean;
}

function toFinitePrice(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function addPriceCandidate(
  candidates: number[],
  value: number | null | undefined
) {
  const price = toFinitePrice(value);
  if (price !== null) {
    candidates.push(price);
  }
}

function isActiveOffer(offer: ProductPriceSeoOffer | null | undefined) {
  return (
    offer?.status === undefined ||
    offer.status === null ||
    offer.status === 'active'
  );
}

function hasUnlimitedTrackingPolicy(product: ProductPriceSeoProduct): boolean {
  const policy = (
    product.effective_policy ??
    product.inventory_tracking_policy ??
    ''
  )
    .trim()
    .toLowerCase();
  return policy === 'continue' || policy === 'serialized_then_unlimited';
}

function hasAdvertisableStock(
  product: ProductPriceSeoProduct,
  stockQuantity: number | null | undefined
) {
  if (product.manage_stock === false || hasUnlimitedTrackingPolicy(product)) {
    return true;
  }

  return stockQuantity === undefined || stockQuantity === null
    ? true
    : stockQuantity > 0;
}

function hasAdvertisableChildStock(
  product: ProductPriceSeoProduct,
  stockQuantity: number | null | undefined
) {
  if (product.manage_stock === false || hasUnlimitedTrackingPolicy(product)) {
    return true;
  }

  if (stockQuantity === undefined) {
    return true;
  }

  if (stockQuantity === null) {
    const parentStock = product.stock_quantity ?? product.stock;
    return parentStock === undefined || parentStock === null
      ? true
      : getEffectiveStock(product) > 0;
  }

  return stockQuantity > 0;
}

export function getProductPriceRange(
  product: ProductPriceSeoProduct
): ProductPriceRange | null {
  if (
    typeof product.status === 'string' &&
    product.status.trim().length > 0 &&
    product.status.trim().toLowerCase() !== 'active'
  ) {
    return null;
  }

  const candidates: number[] = [];

  const variants = (product.variants ?? []).filter(
    (variant): variant is ProductPriceSeoVariant => Boolean(variant)
  );
  const advertisedVariants = filterDefaultAdvertisedVariants(variants, product);
  const hasSelectableVariants =
    product.has_variants === true && variants.length > 0;

  if (
    !hasSelectableVariants &&
    hasAdvertisableStock(product, product.stock_quantity ?? product.stock)
  ) {
    addPriceCandidate(
      candidates,
      toFinitePrice(product.sale_price) ??
        toFinitePrice(product.price) ??
        product.base_price
    );
  }
  if (variants.length === 0) {
    addPriceCandidate(candidates, product.min_variant_price);
    addPriceCandidate(candidates, product.max_variant_price);
  }

  for (const variant of advertisedVariants) {
    const isSerialized =
      variant.inventory_tracking_policy === 'serialized_strict' ||
      variant.inventory_tracking_policy === 'serialized_then_unlimited';
    if (
      isSerialized
        ? isPublicVariantPurchasable(product, variant)
        : hasAdvertisableChildStock(product, variant.stock_quantity)
    ) {
      addPriceCandidate(candidates, variant.price_override ?? product.price);
    }
  }

  for (const offer of (product.offers ?? []).filter(isActiveOffer)) {
    if (hasAdvertisableChildStock(product, offer?.stock_quantity)) {
      addPriceCandidate(candidates, offer?.price);
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const min = Math.min(...candidates);
  const max = Math.max(...candidates);

  return {
    min,
    max,
    hasRange: min !== max,
  };
}
