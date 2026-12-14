import type { FeedProduct } from './feed-types';

export interface GoogleFeedProductOverlayEntry {
  status: string | null;
  hasVariants: boolean | null;
  inventoryTrackingPolicy: string | null;
  updatedAt?: string | null;
  effectivePolicy?: string;
  availableUnits?: number;
}

export interface GoogleFeedVariantOverlayEntry {
  effectivePolicy?: string | null;
  availableUnits?: number | null;
}

export interface GoogleFeedInventoryOverlay {
  products: Record<string, GoogleFeedProductOverlayEntry>;
  variants: Record<string, GoogleFeedVariantOverlayEntry>;
}

export function findGoogleFeedProductsNeedingDeltaOverlay(
  products: readonly FeedProduct[],
  overlay: GoogleFeedInventoryOverlay
): string[] {
  return products
    .filter((product) => {
      const productKey = product.id.toLowerCase();
      const entry = overlay.products[productKey];
      if (!entry) return true;
      if (
        product.updated_at &&
        entry.updatedAt &&
        product.updated_at !== entry.updatedAt
      ) {
        return true;
      }
      if (
        product.status != null &&
        entry.status != null &&
        product.status.trim().toLowerCase() !==
          entry.status.trim().toLowerCase()
      ) {
        return true;
      }
      return Boolean(
        product.variants?.some(
          (v) => !overlay.variants[`${productKey}:${v.id.toLowerCase()}`]
        )
      );
    })
    .map((product) => product.id);
}

export function applyGoogleFeedInventoryOverlay(
  products: FeedProduct[],
  overlay: GoogleFeedInventoryOverlay
): FeedProduct[] {
  return products.flatMap((product) => {
    const productKey = product.id.toLowerCase();
    const productEntry = overlay.products[productKey];
    if (!productEntry) return [product];
    const isActive =
      (productEntry.status ?? 'active').trim().toLowerCase() === 'active';
    if (!isActive) return [];

    const nextVariants = product.variants?.map((variant) => {
      const variantEntry =
        overlay.variants[`${productKey}:${variant.id.toLowerCase()}`];
      if (!variantEntry) {
        if (productEntry.inventoryTrackingPolicy === 'serialized_strict') {
          return {
            ...variant,
            effective_policy: 'serialized_strict',
            available_units: 0,
          };
        }
        if (
          productEntry.inventoryTrackingPolicy ===
            'serialized_then_unlimited' ||
          productEntry.inventoryTrackingPolicy === 'continue'
        ) {
          return {
            ...variant,
            effective_policy: productEntry.inventoryTrackingPolicy,
          };
        }
        return variant;
      }
      return {
        ...variant,
        ...(variantEntry.effectivePolicy != null
          ? { effective_policy: variantEntry.effectivePolicy }
          : {}),
        ...(variantEntry.availableUnits != null
          ? { available_units: variantEntry.availableUnits }
          : {}),
      };
    });

    return [
      {
        ...product,
        status: productEntry.status ?? product.status,
        has_variants: productEntry.hasVariants ?? product.has_variants,
        inventory_tracking_policy:
          productEntry.inventoryTrackingPolicy ??
          product.inventory_tracking_policy,
        ...(productEntry.effectivePolicy !== undefined
          ? { effective_policy: productEntry.effectivePolicy }
          : {}),
        ...(productEntry.availableUnits !== undefined
          ? { available_units: productEntry.availableUnits }
          : {}),
        ...(nextVariants ? { variants: nextVariants } : {}),
      },
    ];
  });
}
