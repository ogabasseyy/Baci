import {
  type CanonicalProductCondition,
  normalizeCanonicalProductCondition,
  resolveCatalogProductAvailability,
  resolveOfferAllocatableStock,
} from '@baci/shared/lib';
import { isPublicVariantPurchasable } from '../src/lib/is-public-variant-purchasable';
import type { McpSearchProductRow } from './search-products-query-helpers';

export interface SearchHydrationVariant {
  id?: string;
  attributes: Record<string, unknown> | null;
  condition?: string | null;
  created_at?: string | null;
  effective_policy?: string | null;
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

export function isSearchVariantAvailable(
  product: McpSearchProductRow,
  variant: SearchHydrationVariant
): boolean {
  return isPublicVariantPurchasable(product, {
    inventory_tracking_policy: variant.effective_policy ?? undefined,
    stock_quantity: variant.stock_quantity,
  });
}

export function isSearchOfferPurchasable(
  product: McpSearchProductRow,
  baseAvailability: ReturnType<typeof resolveCatalogProductAvailability>,
  offer: SearchHydrationOffer
): boolean {
  if (offer.stock_quantity === null || offer.stock_quantity === undefined) {
    return baseAvailability.isPurchasable;
  }

  const rawParentStock = Number(product.stock_quantity ?? 0);
  const parentStock = Number.isFinite(rawParentStock)
    ? Math.max(0, Math.trunc(rawParentStock))
    : 0;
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
  const seenOfferConditions = new Set<string>();
  const availableOffers = offers.filter((offer) => {
    const canonical = normalizeCanonicalProductCondition(offer.condition);
    const firstOfCondition =
      canonical !== '' && !seenOfferConditions.has(canonical);
    if (canonical !== '') seenOfferConditions.add(canonical);
    return (
      isSearchOfferPurchasable(product, baseAvailability, offer) ||
      firstOfCondition
    );
  });

  const basePurchasable =
    !product.has_variants &&
    !serializedLookupFailed &&
    (!condition || baseCondition === condition) &&
    baseAvailability.isPurchasable;

  const pricedOptions = [
    ...variants
      .filter((variant) => isSearchVariantAvailable(product, variant))
      .map((variant) => ({
        price: variant.price_override ?? product.price,
        condition:
          normalizeCanonicalProductCondition(variant.condition) ||
          baseCondition,
      })),
    ...offers
      .filter((offer) =>
        isSearchOfferPurchasable(product, baseAvailability, offer)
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

  return {
    availableOffers,
    basePurchasable,
    pricedOptions,
  };
}
