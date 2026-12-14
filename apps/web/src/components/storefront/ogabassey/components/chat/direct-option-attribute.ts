import { canonicalizeCommerceVariantAxis as canonicalAxis } from '@baci/shared/lib/commerce-variant-axis';
import type { Option } from './direct-option';

export function attribute(option: Option, key: string) {
  const axis = canonicalAxis(key);
  if (!axis) return;
  if (axis === 'condition') return option.condition;
  const matches = Object.entries(option.attributes).filter(
    ([name]) => canonicalAxis(name) === axis
  );
  return matches.length === 1 ? matches[0][1] : undefined;
}
