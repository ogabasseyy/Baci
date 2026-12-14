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
  // An unspecified condition may narrow to one explicit offer. Never erase
  // a known condition or silently pick between different offers.
  const candidates = variants.filter(
    (v) =>
      v.availability === 'in_stock' &&
      axes.every((axis) => {
        if (axis.label === label) return attribute(v, label) === value;
        if (axis.label === 'Condition' && !current.condition) return true;
        return attribute(v, axis.label) === attribute(current, axis.label);
      })
  );
  if (candidates.length === 1) return candidates[0];
  if (label === 'Condition') return undefined;
  const exact = candidates.filter((v) => v.condition === current.condition);
  return exact.length === 1 ? exact[0] : undefined;
}
