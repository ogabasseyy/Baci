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
  completeActiveSet?: boolean;
  products: Record<string, GoogleFeedProductOverlayEntry>;
  variants: Record<string, GoogleFeedVariantOverlayEntry>;
}

export function applyGoogleFeedInventoryOverlay(
  products: FeedProduct[],
  overlay: GoogleFeedInventoryOverlay
): FeedProduct[] {
  return products.flatMap((product) => {
    const productKey = product.id.toLowerCase();
    const productEntry = overlay.products[productKey];
    if (!productEntry) return overlay.completeActiveSet ? [] : [product];
    const isActive =
      (productEntry.status ?? 'active').trim().toLowerCase() === 'active';
    if (!isActive) return [];

    const nextVariants = product.variants?.map((variant) => {
      const variantEntry =
        overlay.variants[`${productKey}:${variant.id.toLowerCase()}`];
      if (!variantEntry) {
        const ownVariantPolicy =
          variant.effective_policy ?? variant.inventory_tracking_policy;
        if (ownVariantPolicy === 'serialized_strict') {
          return {
            ...variant,
            effective_policy: 'serialized_strict',
            available_units:
              typeof variant.available_units === 'number' &&
              Number.isFinite(variant.available_units)
                ? Math.max(0, Math.trunc(variant.available_units))
                : 0,
          };
        }
        if (
          ownVariantPolicy === 'serialized_then_unlimited' ||
          ownVariantPolicy === 'continue' ||
          ownVariantPolicy === 'off'
        ) {
          return {
            ...variant,
            effective_policy: ownVariantPolicy,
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
