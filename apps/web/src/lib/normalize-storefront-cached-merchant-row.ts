import { normalizeStorefrontBrandSettings } from '@baci/shared/lib/storefront-brand-settings';
import type { CachedMerchant } from '@/lib/cached-data';
import type { MerchantFeatureSettings } from '@/lib/merchant-feature-settings';
import { merchantFeatureSettingsDefaults } from '@/lib/merchant-feature-settings-defaults';
import {
  normalizeCachedMerchantEntity,
  redactUnpublishedMerchantContactFields,
} from '@/lib/normalize-cached-merchant';
import type { StorefrontMerchantSnapshotRow } from '@/lib/storefront-merchant-snapshot';

/**
 * Normalizes a raw `resolve_storefront_public_snapshot_v2` /
 * `resolve_storefront_cached_merchant` snapshot row into a `CachedMerchant`.
 *
 * Redacts personal contact fields and strips `storefront_brand_settings` for
 * unpublished merchants, normalizes published brand settings fail-closed, and
 * falls back to default public feature settings when missing.
 */
export function normalizeResolvedStorefrontCachedMerchantRow(
  row: StorefrontMerchantSnapshotRow
): CachedMerchant | null {
  if (
    !row.merchant_data ||
    typeof row.merchant_data !== 'object' ||
    Array.isArray(row.merchant_data)
  ) {
    return null;
  }

  const merchant = row.merchant_data as unknown as CachedMerchant;
  if (typeof merchant.id !== 'string' || typeof merchant.slug !== 'string') {
    return null;
  }

  redactUnpublishedMerchantContactFields(merchant);

  const storefrontBrandSettings = !merchant.is_published
    ? null
    : merchant.storefront_brand_settings != null
      ? normalizeStorefrontBrandSettings(merchant.storefront_brand_settings)
      : merchant.storefront_brand_settings;

  const featureSettings =
    row.feature_settings &&
    typeof row.feature_settings === 'object' &&
    !Array.isArray(row.feature_settings)
      ? (row.feature_settings as MerchantFeatureSettings)
      : (merchantFeatureSettingsDefaults.buildPublicDefault(
          merchant.id
        ) as MerchantFeatureSettings);

  return {
    ...normalizeCachedMerchantEntity({
      ...merchant,
      ...(storefrontBrandSettings !== undefined
        ? { storefront_brand_settings: storefrontBrandSettings }
        : {}),
      custom_domain: row.custom_domain ?? undefined,
    }),
    feature_settings: featureSettings,
  };
}
