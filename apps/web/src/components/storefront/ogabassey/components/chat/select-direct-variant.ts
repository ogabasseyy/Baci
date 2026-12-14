import type { Option } from './direct-option';
import { attribute } from './direct-option-attribute';
import { variantChoices } from './direct-variant-choices';

export function selectVariant(
  variants: Option[],
  current: Option | undefined,
  label: string,
  value: string
) {
  if (!current) {
    const matches = variants.filter(
      (v) => v.availability === 'in_stock' && attribute(v, label) === value
    );
    return matches.length === 1 ? matches[0] : undefined;
  }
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
