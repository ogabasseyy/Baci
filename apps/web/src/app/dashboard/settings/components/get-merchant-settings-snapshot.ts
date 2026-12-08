import {
  normalizeStorefrontBrandSettings,
  type RegisteredAddress,
  type StorefrontBrandSettings,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchDashboardMerchantContext } from '@/hooks/merchant/fetch-dashboard-merchant-context';
import { createClient } from '@/lib/supabase/client';
import { buildSocialMediaDraftFromRecord } from './settings-social-media-draft';
import {
  type RegisteredAddressFormValues,
  toRegisteredAddressFormValues,
} from './storefront-profile-values';

export interface MerchantSettingsSnapshot {
  business_name: string;
  country: string;
  /** merchants.phone: the business number couriers call for pickups. */
  phone: string;
  registered_address?: RegisteredAddressFormValues;
  site_description: string;
  site_tagline?: string;
  site_title?: string;
  social_media?: Record<string, string>;
  social_media_twitter?: string;
  storefront_brand_settings?: StorefrontBrandSettings;
  support_email: string;
  support_phone: string;
  updated_at: string;
}

function readTwitterHandle(socialMedia: unknown): string {
  if (
    !socialMedia ||
    typeof socialMedia !== 'object' ||
    Array.isArray(socialMedia)
  ) {
    return '';
  }
  const value = (socialMedia as Record<string, unknown>).twitter;
  return typeof value === 'string' ? value : '';
}

export async function getMerchantSettingsSnapshot(
  merchantId: string
): Promise<MerchantSettingsSnapshot> {
  const { merchant } = await fetchDashboardMerchantContext(
    createClient() as SupabaseClient
  );

  if (!merchant || merchant.id !== merchantId || !merchant.updated_at) {
    throw new Error('Store settings changed. Reload before saving again.');
  }

  return {
    business_name: merchant.business_name ?? '',
    country: merchant.country ?? 'NG',
    phone: merchant.phone ?? '',
    registered_address: toRegisteredAddressFormValues(
      merchant.registered_address as RegisteredAddress | null | undefined
    ),
    site_description: merchant.site_description ?? '',
    site_tagline: merchant.site_tagline ?? '',
    site_title: merchant.site_title ?? '',
    social_media: buildSocialMediaDraftFromRecord(merchant.social_media),
    social_media_twitter: readTwitterHandle(merchant.social_media),
    storefront_brand_settings: normalizeStorefrontBrandSettings(
      merchant.storefront_brand_settings
    ),
    support_email: merchant.support_email ?? '',
    support_phone: merchant.support_phone ?? '',
    updated_at: merchant.updated_at,
  };
}
