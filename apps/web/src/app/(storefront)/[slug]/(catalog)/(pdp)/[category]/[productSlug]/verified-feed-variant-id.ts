import { normalizeCanonicalProductCondition } from '@baci/shared/lib/product-condition';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import {
  canonicalFeedAttributes,
  resolveFeedFinish,
} from '@/lib/feed-variant-attributes';
import type { ProductVariant } from '@/lib/products';
import type { CategoryProductRouteSearchParams } from './critical-variant-selection';

const FEED_AXES = new Set([
  'storage',
  'color',
  'color_hex',
  'ram',
  'sim_type',
  'processor',
  'platform',
  'connectivity',
  'screen_size',
  'graphics',
  'display_type',
  'pn',
  'size',
  'os',
  'display',
  'model',
  'gpu',
  'warranty',
  'case_size',
  'resolution',
]);

// Only narrow the resolver's input when every supplied axis describes the
// named SKU. Offers, repeated parameters and conflicting attributes must
// retain the full storefront resolution path.
export function verifiedFeedVariantId(
  params: CategoryProductRouteSearchParams,
  variant: ProductVariant | undefined
) {
  if (
    !variant?.id ||
    params.variantId !== variant.id ||
    typeof params.condition !== 'string' ||
    !/^(new|used|refurbished|open_box)$/.test(params.condition) ||
    normalizeCanonicalProductCondition(params.condition) !==
      normalizeCanonicalProductCondition(variant.condition)
  )
    return undefined;
  const attributes = canonicalFeedAttributes(
    variant,
    resolveFeedFinish(variant)
  );
  let axes = 0;
  for (const [key, value] of Object.entries(params)) {
    if (key === 'variantId' || key === 'condition') continue;
    // The domain rewrite partitions HTML by metadata mode. Neither mode
    // selects a SKU or counts towards the required feed attributes.
    if (
      key === STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM &&
      (value === 'streaming' || value === 'metadata-blocking')
    )
      continue;
    if (
      !FEED_AXES.has(key) ||
      typeof value !== 'string' ||
      !value.trim() ||
      attributes[key] !== value
    )
      return undefined;
    axes++;
  }
  return axes ? variant.id : undefined;
}
