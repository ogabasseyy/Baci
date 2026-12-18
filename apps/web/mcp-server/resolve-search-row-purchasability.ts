import {
  type CanonicalProductCondition,
  getEffectiveProductStock,
  normalizeCanonicalProductCondition,
  resolveCatalogProductAvailability,
  resolveOfferAllocatableStock,
} from '@baci/shared/lib';
import { isPublicVariantPurchasable } from '../src/lib/is-public-variant-purchasable';
import type { McpSearchProductRow } from './search-products-query-helpers';

export interface SearchHydrationVariant {
  id?: string;
  attributes: Record<string, unknown> | null;
  available_units?: number | null;
  condition?: string | null;
  created_at?: string | null;
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
  price_override?: number | null;
  product_id: string;
  stock_quantity?: number | null;
}

export interface SearchHydrationOffer {
  id?: string;
  condition: string | null;
  price: number | null;
  compare_at_price?: number | null;
  stock_quantity: number | null;
}

function isSearchVariantAvailable(
  product: McpSearchProductRow,
  variant: SearchHydrationVariant
): boolean {
  return isPublicVariantPurchasable(product, {
    available_units: variant.available_units,
    effective_policy: variant.effective_policy,
    inventory_tracking_policy:
      variant.inventory_tracking_policy ?? variant.effective_policy ?? undefined,
    stock_quantity: variant.stock_quantity,
  });
}

function isSearchOfferPurchasable(
  product: McpSearchProductRow,
  baseAvailability: ReturnType<typeof resolveCatalogProductAvailability>,
  offer: SearchHydrationOffer,
  serializedLookupFailed = false
): boolean {
  if (serializedLookupFailed && product.has_variants !== true) {
    return false;
  }
  if (offer.stock_quantity === null || offer.stock_quantity === undefined) {
    return baseAvailability.isPurchasable;
  }

  const parentStock = getEffectiveProductStock(product);
  const allocatable = resolveOfferAllocatableStock(offer.stock_quantity, {
    effective_policy: product.effective_policy,
    inventory_tracking_policy: product.inventory_tracking_policy,
    availableUnits: product.available_units ?? parentStock,
    parentStock,
  });

  return allocatable === null
    ? baseAvailability.sellWhenOutOfStock
    : allocatable > 0;
}

function resolveOfferSummaryStockQuantity(
  product: McpSearchProductRow,
  baseAvailability: ReturnType<typeof resolveCatalogProductAvailability>,
  offer: SearchHydrationOffer
): number {
  const parentStock = getEffectiveProductStock(product);
  const allocatable = resolveOfferAllocatableStock(offer.stock_quantity, {
    effective_policy: product.effective_policy,
    inventory_tracking_policy: product.inventory_tracking_policy,
    availableUnits: product.available_units ?? parentStock,
    parentStock,
  });
  if (allocatable === null) {
    if (baseAvailability.sellWhenOutOfStock) {
      return Number.MAX_SAFE_INTEGER;
    }
    return baseAvailability.isPurchasable
      ? Math.max(1, baseAvailability.onHandQuantity)
      : 0;
  }
  return allocatable;
}

export function resolveSearchRowPurchasability({
  product,
  baseCondition,
  condition,
  variants,
  offers,
  serializedLookupFailed = false,
}: {
  product: McpSearchProductRow;
  baseCondition: CanonicalProductCondition;
  condition: CanonicalProductCondition | '';
  variants: readonly SearchHydrationVariant[];
  offers: readonly SearchHydrationOffer[];
  serializedLookupFailed?: boolean;
}) {
  const baseAvailability = resolveCatalogProductAvailability(product);
  const availableVariants = variants.filter((variant) =>
    isSearchVariantAvailable(product, variant)
  );
  const availableOffers = offers.filter((offer) =>
    isSearchOfferPurchasable(
      product,
      baseAvailability,
      offer,
      serializedLookupFailed
    )
  );
  const seenOfferConditions = new Set<string>();
  const resolvableOffers = offers.filter((offer) => {
    const canonical = normalizeCanonicalProductCondition(offer.condition);
    const firstOfCondition =
      canonical !== '' && !seenOfferConditions.has(canonical);
    if (canonical !== '') seenOfferConditions.add(canonical);
    return (
      isSearchOfferPurchasable(
        product,
        baseAvailability,
        offer,
        serializedLookupFailed
      ) || firstOfCondition
    );
  });

  const baseInventoryPurchasable =
    !product.has_variants &&
    !serializedLookupFailed &&
    baseAvailability.isPurchasable;
  const basePurchasable =
    baseInventoryPurchasable && (!condition || baseCondition === condition);

  const pricedOptions = [
    ...availableVariants.map((variant) => ({
      price: variant.price_override ?? product.price,
      condition:
        normalizeCanonicalProductCondition(variant.condition) || baseCondition,
    })),
    ...offers
      .filter((offer) =>
        isSearchOfferPurchasable(
          product,
          baseAvailability,
          offer,
          serializedLookupFailed
        )
      )
      .map((offer) => ({
        price: offer.price,
        condition:
          normalizeCanonicalProductCondition(offer.condition) || baseCondition,
      })),
    ...(basePurchasable
      ? [{ price: product.price, condition: baseCondition }]
      : []),
  ].filter(
    (option): option is { price: number; condition: CanonicalProductCondition } =>
      typeof option.price === 'number' &&
      Number.isFinite(option.price) &&
      option.price >= 0
  );

  const summaryProduct =
    condition && baseCondition !== condition && product.has_variants !== true
      ? {
          ...product,
          stock: 0,
          stock_quantity: 0,
          available_units: 0,
          manage_stock: true,
          effective_policy: 'off',
          inventory_tracking_policy: 'off',
        }
      : product;
  const summaryOffers = offers.map((offer) => ({
    stock_quantity: resolveOfferSummaryStockQuantity(
      product,
      baseAvailability,
      offer
    ),
  }));

  return {
    availableOffers,
    availableVariants,
    baseInventoryPurchasable,
    basePurchasable,
    pricedOptions,
    resolvableOffers,
    summaryOffers,
    summaryProduct,
  };
}
