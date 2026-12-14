import { projectAttributes } from '@/lib/chatwoot/product-card-project-attributes';
import type { Option } from './direct-option';

export function sameConfiguration(a: Option, b: Option) {
  const first = projectAttributes(a.attributes);
  const second = projectAttributes(b.attributes);
  return (
    first !== null &&
    second !== null &&
    a.condition === b.condition &&
    Object.keys(first).length === Object.keys(second).length &&
    Object.entries(first).every(([key, value]) => second[key] === value)
  );
}
