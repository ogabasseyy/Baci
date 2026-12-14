import { canonicalizeCommerceVariantAxis as canonicalAxis } from '@baci/shared/lib/commerce-variant-axis';
import type { Option } from './direct-option';
import { attribute } from './direct-option-attribute';

export function variantChoices(variants: Option[]) {
  const labels = new Map<string, string>();
  for (const v of variants) {
    for (const key of Object.keys(v.attributes)) {
      const normalized = canonicalAxis(key);
      if (!normalized) continue;
      if (!labels.has(normalized)) labels.set(normalized, key);
    }
  }
  if (variants.some((v) => v.condition)) labels.set('condition', 'Condition');
  return [...labels.values()].map((label) => ({
    label,
    values: [
      ...new Set(
        variants
          .map((v) => attribute(v, label))
          .filter((x): x is string => Boolean(x))
      ),
    ],
  }));
}
