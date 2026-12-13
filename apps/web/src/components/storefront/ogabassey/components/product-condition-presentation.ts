import {
  formatProductConditionDisplayLabel,
  normalizeCanonicalProductCondition,
  type ProductConditionLabelPreset,
} from '@baci/shared/lib/product-condition';

export interface ProductConditionPresentation {
  badgeClass: string;
  label?: string;
}

export function resolveProductConditionPresentation(
  condition: string | null | undefined,
  conditionPreset: ProductConditionLabelPreset = 'nigerian_electronics'
): ProductConditionPresentation {
  const canonicalCondition = normalizeCanonicalProductCondition(condition);
  const label = condition
    ? (formatProductConditionDisplayLabel(condition, conditionPreset) ??
      condition)
    : undefined;

  const badgeClass =
    canonicalCondition === 'new'
      ? 'bg-gray-900'
      : canonicalCondition === 'open_box'
        ? 'bg-indigo-600'
        : condition === 'New & Used'
          ? 'bg-purple-600'
          : condition === 'Multiple Conditions'
            ? 'bg-store-primary'
            : 'bg-stone-500';

  return { badgeClass, label };
}
