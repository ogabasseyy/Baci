import type { ChatwootProductCard } from '@/schemas/chatwoot-product-card';

export type Option = ChatwootProductCard['variants'][number];

export function attribute(option: Option, key: string) {
  if (key.toLowerCase() === 'condition') return option.condition;
  return Object.entries(option.attributes).find(
    ([k]) => k.toLowerCase() === key.toLowerCase()
  )?.[1];
}

export function variantChoices(variants: Option[]) {
  const labels = new Map<string, string>();
  for (const v of variants) {
    for (const key of Object.keys(v.attributes)) {
      const normalized = key.toLowerCase();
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

export function selectVariant(
  variants: Option[],
  current: Option,
  label: string,
  value: string
) {
  const axes = variantChoices(variants);
  return variants.find(
    (v) =>
      v.availability === 'in_stock' &&
      axes.every(
        (axis) =>
          attribute(v, axis.label) ===
          (axis.label === label ? value : attribute(current, axis.label))
      )
  );
}

export function toCartSelection(v: Option) {
  return {
    variantId: v.id,
    variantAttributes: v.attributes,
    color: attribute(v, 'color'),
    storage: attribute(v, 'storage'),
    condition: v.condition,
  };
}

export function sameConfiguration(a: Option, b: Option) {
  return (
    a.condition === b.condition &&
    Object.keys(a.attributes).length === Object.keys(b.attributes).length &&
    Object.entries(a.attributes).every(
      ([key, value]) => b.attributes[key] === value
    )
  );
}
