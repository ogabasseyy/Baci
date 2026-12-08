import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import {
  formatProductConditionDisplayLabel,
  normalizeCanonicalProductCondition,
  type ProductConditionLabelPreset,
} from '@baci/shared/lib/product-condition';

export interface CartConditionBadgeItem {
  condition?: string;
  variantAttributes?: Record<string, string>;
}

/**
 * Resolves the display label and theme-aware badge classes for a cart line item's
 * normalized product condition.
 */
export function getCartItemConditionBadge(
  item: CartConditionBadgeItem,
  conditionPreset: ProductConditionLabelPreset = 'nigerian_electronics'
): { label: string; badgeClassName: string } | null {
  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(item.variantAttributes ?? {})) {
    const axis = canonicalizeCommerceVariantAxis(key);
    if (axis && typeof value === 'string' && value.trim()) {
      attributes[axis] = value.trim();
    }
  }
  const rawCondition =
    (typeof item.condition === 'string' ? item.condition.trim() : '') ||
    attributes.condition;
  if (!rawCondition) return null;

  const canonical = normalizeCanonicalProductCondition(rawCondition);
  const label =
    formatProductConditionDisplayLabel(rawCondition, conditionPreset) ||
    rawCondition;
  const badgeClassName =
    canonical === 'new'
      ? 'bg-store-background-text text-store-background'
      : canonical === 'open_box'
        ? 'bg-store-primary text-store-primary-text'
        : 'bg-store-background-text/80 text-store-background';

  return { label, badgeClassName };
}
