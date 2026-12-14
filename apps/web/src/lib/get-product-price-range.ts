import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  resolveOfferAllocatableStock,
} from '@baci/shared/lib';
import { filterDefaultAdvertisedVariants } from './default-advertised-variants';

export interface ProductPriceSeoVariant {
  attributes?: Record<string, unknown> | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
  in_stock?: boolean;
  is_purchasable?: boolean;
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
  available_units?: number | null;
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

function isActiveOffer(
  offer: ProductPriceSeoOffer | null | undefined
): offer is ProductPriceSeoOffer {
  return (
    Boolean(offer) &&
    (offer?.status === undefined ||
      offer.status === null ||
      offer.status === 'active')
  );
}

function isOfferAdvertisable(
  product: ProductPriceSeoProduct,
  baseAvailability: ReturnType<typeof resolveCatalogProductAvailability>,
  offer: ProductPriceSeoOffer
): boolean {
  const hasExplicitOfferScalar =
    offer.stock_quantity !== null && offer.stock_quantity !== undefined;
  if (!hasExplicitOfferScalar && baseAvailability.sellWhenOutOfStock) {
    return true;
  }

  const rawParentStock = Number(product.stock_quantity ?? product.stock ?? 0);
  const parentStock = Number.isFinite(rawParentStock)
    ? Math.max(0, Math.trunc(rawParentStock))
    : 0;
  const allocatable = resolveOfferAllocatableStock(offer.stock_quantity, {
    effective_policy: product.effective_policy,
    inventory_tracking_policy: product.inventory_tracking_policy,
    availableUnits: product.available_units ?? parentStock,
    parentStock,
  });

  if (allocatable === null) {
    return baseAvailability.sellWhenOutOfStock;
  }

  return allocatable > 0;
}

export function getProductPriceRange(
  product: ProductPriceSeoProduct
): ProductPriceRange | null {
  const baseAvailability = resolveCatalogProductAvailability(product, {
    nullManageStockPolicy: 'managed',
  });
  if (baseAvailability.mode === 'inactive') {
    return null;
  }

  const candidates: number[] = [];
  const variants = (product.variants ?? []).filter(
    (variant): variant is ProductPriceSeoVariant => Boolean(variant)
  );
  const advertisedVariants = filterDefaultAdvertisedVariants(variants, product);
  const hasSelectableVariants =
    product.has_variants === true &&
    (variants.length > 0 || !baseAvailability.sellWhenOutOfStock);

  if (!hasSelectableVariants && baseAvailability.isPurchasable) {
    addPriceCandidate(
      candidates,
      toFinitePrice(product.sale_price) ??
        toFinitePrice(product.price) ??
        product.base_price
    );
  }
  const canUseDenormalizedVariantPrices =
    product.has_variants !== true || baseAvailability.sellWhenOutOfStock;
  if (
    variants.length === 0 &&
    baseAvailability.isPurchasable &&
    canUseDenormalizedVariantPrices
  ) {
    addPriceCandidate(candidates, product.min_variant_price);
    addPriceCandidate(candidates, product.max_variant_price);
  }

  for (const variant of advertisedVariants) {
    const resolvedVariant = resolveCatalogVariantAvailability(
      product,
      variant,
      {
        missingVariantStockPolicy: 'inherit_parent',
        nullManageStockPolicy: 'managed',
      }
    );
    if (resolvedVariant.isPurchasable) {
      addPriceCandidate(candidates, variant.price_override ?? product.price);
    }
  }

  for (const offer of (product.offers ?? []).filter(isActiveOffer)) {
    if (isOfferAdvertisable(product, baseAvailability, offer)) {
      addPriceCandidate(candidates, offer.price);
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
