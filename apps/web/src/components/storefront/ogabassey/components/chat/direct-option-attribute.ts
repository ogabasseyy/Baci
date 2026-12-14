import type { Option } from './direct-option';

export function attribute(option: Option, key: string) {
  if (key.toLowerCase() === 'condition') return option.condition;
  return Object.entries(option.attributes).find(
    ([k]) => k.toLowerCase() === key.toLowerCase()
  )?.[1];
}
