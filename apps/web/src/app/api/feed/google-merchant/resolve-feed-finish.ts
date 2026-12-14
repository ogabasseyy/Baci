import { stripHtmlTags } from '@/lib/sanitize-core';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';
import type { FeedVariant } from './feed-types';

// Prefer the established alias order, ignoring placeholders even when
// multiple raw keys normalize to the same alias.
export function resolveFeedFinish(variant: FeedVariant) {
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
