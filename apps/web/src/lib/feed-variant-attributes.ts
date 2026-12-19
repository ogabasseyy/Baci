import { stripHtmlTags } from '@/lib/sanitize-core';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';

interface VariantAttributes {
  attributes?: Record<string, unknown> | null;
}

// Prefer the established alias order, ignoring placeholders even when
// multiple raw keys normalize to the same alias.
export function resolveFeedFinish(variant: VariantAttributes) {
  const valid = new Map<string, string>();
  let supplied = false;
  for (const [raw, value] of Object.entries(variant.attributes ?? {})) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const key = raw
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (!/^colou?r(?:_?hex)?$/.test(key)) continue;
    supplied = true;
    const candidate = stripHtmlTags(value).replace(/\s+/g, ' ').trim();
    if (
      key.endsWith('hex')
        ? !/^#?(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(candidate)
        : isUnsupportedSpecValue(candidate)
    )
      continue;
    valid.set(key, candidate);
  }
  const name = valid.get('color') ?? valid.get('colour');
  const hex =
    valid.get('color_hex') ??
    valid.get('colour_hex') ??
    valid.get('colourhex') ??
    valid.get('colorhex');
  return { name, hex, supplied };
}

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';
export const canonicalFeedAttributes = (
  variant: VariantAttributes,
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
          ![
            'color',
            'colour',
            'color_hex',
            'colour_hex',
            'colourhex',
            'colorhex',
            'variantid',
            'variant_id',
            'condition',
          ].includes(key)
      )
    ),
    ...(name ? { color: name } : {}),
    ...(hex ? { color_hex: hex } : {}),
  };
};
