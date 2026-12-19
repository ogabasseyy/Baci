import { RESERVED_FEED_ATTRIBUTES } from '@/config/feed-variant-attributes';
import type { resolveFeedFinish } from './resolve-feed-finish';

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';
export const canonicalFeedAttributes = (
  variant: Parameters<typeof resolveFeedFinish>[0],
  finish?: ReturnType<typeof resolveFeedFinish>
): Record<string, string | number> => {
  const entries = Object.entries(variant.attributes || {});
  const normalizedEntries = entries.map(
    ([key, value]) =>
      [
        key
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_'),
        // Finite numbers survive for the detail builder, which formats
        // capacities such as storage itself; anything else must be text.
        typeof value === 'number' && Number.isFinite(value)
          ? value
          : text(value),
      ] as const
  );
  const normalized = Object.fromEntries(normalizedEntries);
  const name = finish
    ? finish.name
    : text(normalized.color) || text(normalized.colour);
  const hex = finish
    ? finish.hex
    : text(normalized.color_hex) ||
      text(normalized.colour_hex) ||
      text(normalized.colourhex) ||
      text(normalized.colorhex);
  return {
    ...Object.fromEntries(
      normalizedEntries.filter(
        ([key, value]) =>
          (typeof value === 'number' || text(value)) &&
          !RESERVED_FEED_ATTRIBUTES.has(key)
      )
    ),
    ...(name ? { color: name } : {}),
    ...(hex ? { color_hex: hex } : {}),
  };
};
