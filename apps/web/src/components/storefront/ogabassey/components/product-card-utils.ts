import {
  formatProductConditionDisplayLabel,
  normalizeCanonicalProductCondition,
  type ProductConditionLabelPreset,
} from '@baci/shared/lib/product-condition';
import type { Product } from '../types';

/** Strips HTML tags iteratively to prevent bypass via nested tags like `<<script>script>`. */
export function stripHtml(html: string): string {
  if (!html) return '';
  let result = html;
  let prev = '';
  while (result !== prev) {
    prev = result;
    result = result.replace(/<[^>]*>/g, '');
  }
  return result;
}

/** Only real, finite, positive ratings earn a star row. */
export function hasVisibleRating(rating: number | undefined): rating is number {
  return typeof rating === 'number' && Number.isFinite(rating) && rating > 0;
}

const PLATFORM_LABELS: Record<string, string> = {
  'Nintendo Switch': 'Switch',
  'PlayStation 4': 'PS4',
  'PlayStation 5': 'PS5',
};

/** Resolves the platform or condition badge styling and display text for a product card. */
export function resolveProductCardBadge(
  product: Product,
  conditionPreset?: ProductConditionLabelPreset
): { colorClass: string; label: string } | null {
  const platform = product.variant_attributes?.Platform;
  if (!platform && !product.condition) return null;
  if (platform) {
    const badgeText = Array.isArray(platform)
      ? 'Multi-Platform'
      : String(platform);
    const lower = badgeText.toLowerCase();
    const colorClass = /playstation|ps5|ps4/.test(lower)
      ? 'ogabassey-product-card-badge--playstation'
      : lower.includes('xbox')
        ? 'ogabassey-product-card-badge--xbox'
        : /nintendo|switch/.test(lower)
          ? 'ogabassey-product-card-badge--nintendo'
          : lower.includes('multi')
            ? 'ogabassey-product-card-badge--multi'
            : 'ogabassey-product-card-badge--condition';
    return { colorClass, label: PLATFORM_LABELS[badgeText] ?? badgeText };
  }

  const rawCondition = String(product.condition || '');
  const canonicalCondition = normalizeCanonicalProductCondition(rawCondition);
  const label = conditionPreset
    ? (formatProductConditionDisplayLabel(rawCondition, conditionPreset) ??
      rawCondition)
    : rawCondition;
  const colorClass =
    canonicalCondition === 'new' || product.condition === 'New'
      ? 'ogabassey-product-card-badge--new'
      : 'ogabassey-product-card-badge--condition';
  return { colorClass, label };
}

/** Builds a concise metadata snippet when a product has no authored description. */
export function buildFallbackProductSnippet(
  product: Product,
  conditionPreset?: ProductConditionLabelPreset
): string {
  const conditionLabel = conditionPreset
    ? (formatProductConditionDisplayLabel(product.condition, conditionPreset) ??
      product.condition?.trim())
    : product.condition?.trim();
  const brand = product.brand?.trim();
  const categoryName =
    product.categories?.name?.trim() || product.category?.trim();
  const displayCategory =
    categoryName && categoryName.toLowerCase() !== 'general'
      ? categoryName
      : undefined;

  return [conditionLabel, brand, displayCategory]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
}
