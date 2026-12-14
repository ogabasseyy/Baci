import type { Option } from './direct-option';

export function sameConfiguration(a: Option, b: Option) {
  return (
    a.condition === b.condition &&
    Object.keys(a.attributes).length === Object.keys(b.attributes).length &&
    Object.entries(a.attributes).every(
      ([key, value]) => b.attributes[key] === value
    )
  );
}
