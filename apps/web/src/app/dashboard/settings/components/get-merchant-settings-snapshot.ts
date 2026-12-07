import {
  normalizeStorefrontBrandSettings,
  type RegisteredAddress,
  type StorefrontBrandSettings,
} from '@baci/shared';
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
  const { data, error } = await createClient()
    .from('merchants')
    .select(
      'business_name, country, phone, registered_address, site_description, site_tagline, site_title, social_media, storefront_brand_settings, support_email, support_phone, updated_at'
    )
    .eq('id', merchantId)
    .single();

  if (error) throw error;
  if (!data.updated_at) {
    throw new Error('Store settings changed. Reload before saving again.');
  }

  return {
    business_name: data.business_name ?? '',
    country: data.country ?? 'NG',
    phone: data.phone ?? '',
    registered_address: toRegisteredAddressFormValues(
      data.registered_address as RegisteredAddress | null | undefined
    ),
    site_description: data.site_description ?? '',
    site_tagline: data.site_tagline ?? '',
    site_title: data.site_title ?? '',
    social_media: buildSocialMediaDraftFromRecord(data.social_media),
    social_media_twitter: readTwitterHandle(data.social_media),
    storefront_brand_settings: normalizeStorefrontBrandSettings(
      data.storefront_brand_settings
    ),
    support_email: data.support_email ?? '',
    support_phone: data.support_phone ?? '',
    updated_at: data.updated_at,
  };
}
