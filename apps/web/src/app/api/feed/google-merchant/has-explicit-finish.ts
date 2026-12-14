import { stripHtmlTags } from '@/lib/sanitize-core';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';
import type { FeedVariant } from './feed-types';

// Image matching uses raw colour keys. Inspect every supported alias here so
// a placeholder cannot hide a valid name or swatch on an unpictured SKU.
export function hasExplicitFinish(variant: FeedVariant) {
  return Object.entries(variant.attributes ?? {}).some(([raw, value]) => {
    if (typeof value !== 'string') return false;
    const key = raw
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (/^colou?r_?hex$/.test(key)) {
      return /^#?(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(
        value.trim()
      );
    }
    return (
      (key === 'color' || key === 'colour') &&
      !isUnsupportedSpecValue(stripHtmlTags(value).replace(/\s+/g, ' ').trim())
    );
  });
}
