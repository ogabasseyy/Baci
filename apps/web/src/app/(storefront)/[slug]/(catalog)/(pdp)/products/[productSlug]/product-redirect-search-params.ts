import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import type { ResolvedSearchParams } from './product-page-types';

const LEGACY_SELECTION_PARAM_KEYS = new Set([
  'selectedoptions',
  'variant',
  'variantid',
  'variant_id',
]);

function normalizeSearchParamKey(key: string) {
  return key
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function appendSearchParamValue(
  params: URLSearchParams,
  key: string,
  value: string | string[] | undefined
) {
  if (typeof value === 'string') {
    params.append(key, value);
    return;
  }

  if (!Array.isArray(value)) {
    return;
  }

  for (const entry of value) {
    if (typeof entry === 'string') {
      params.append(key, entry);
    }
  }
}

/**
 * Builds public redirect query parameters while stripping internal middleware
 * cache-bucket keys and optional stale selection parameter keys.
 */
export function buildProductRedirectSearchParams(
  searchParams: ResolvedSearchParams,
  excludedParamKeys?: readonly string[]
): URLSearchParams {
  const nextParams = new URLSearchParams();
  const excludedNormalized = new Set(
    (excludedParamKeys ?? []).map((key) => normalizeSearchParamKey(key))
  );

  for (const [key, value] of Object.entries(searchParams)) {
    const normalizedKey = normalizeSearchParamKey(key);
    if (
      normalizedKey === STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM ||
      (excludedParamKeys &&
        (excludedNormalized.has(normalizedKey) ||
          LEGACY_SELECTION_PARAM_KEYS.has(normalizedKey)))
    ) {
      continue;
    }

    appendSearchParamValue(nextParams, key, value);
  }

  return nextParams;
}
