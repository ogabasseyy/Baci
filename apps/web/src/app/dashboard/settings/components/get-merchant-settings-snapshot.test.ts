import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc, from }),
}));

import { getMerchantSettingsSnapshot } from './get-merchant-settings-snapshot';

describe('getMerchantSettingsSnapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the complete canonical profile via get_user_merchant_context RPC without direct merchants table SELECT', async () => {
    rpc.mockResolvedValue({
      data: {
        merchant: {
          id: 'merchant-a',
          business_name: 'Merchant A',
          country: 'NG',
          phone: '+2348012345678',
          registered_address: {
            street: '2 Olaide Tomori St',
            city: 'Ikeja',
            state: 'Lagos',
            postal_code: '100271',
            country: 'Nigeria',
          },
          site_description: 'Useful goods.',
          site_tagline: 'Quality devices daily',
          site_title: 'Merchant A — Phones & Laptops',
          social_media: { twitter: '@merchanta', instagram: '@merchanta_ig' },
          storefront_brand_settings: {
            seo_title_separator: '—',
            condition_label_preset: 'nigerian_electronics',
            assistant_name: '  Helper  ',
            allow_agent_discovery: false,
            ignored_unknown: 'drop-me',
          },
          support_email: 'support@example.com',
          support_phone: '+2348000000000',
          updated_at: '2026-08-04T06:00:00.000Z',
        },
        primaryDomain: null,
        staffAccess: {
          isStaff: false,
          isOwner: true,
          role: null,
          permissions: { full_access: { all: true } },
        },
      },
      error: null,
    });

    await expect(getMerchantSettingsSnapshot('merchant-a')).resolves.toEqual({
      business_name: 'Merchant A',
      country: 'NG',
      phone: '+2348012345678',
      registered_address: {
        street: '2 Olaide Tomori St',
        city: 'Ikeja',
        state: 'Lagos',
        postal_code: '100271',
        country: 'Nigeria',
      },
      site_description: 'Useful goods.',
      site_tagline: 'Quality devices daily',
      site_title: 'Merchant A — Phones & Laptops',
      social_media: {
        twitter: '@merchanta',
        facebook: '',
        instagram: '@merchanta_ig',
        tiktok: '',
        youtube: '',
        pinterest: '',
        linkedin: '',
        snapchat: '',
      },
      social_media_twitter: '@merchanta',
      storefront_brand_settings: {
        seo_title_separator: '—',
        condition_label_preset: 'nigerian_electronics',
        assistant_name: 'Helper',
        allow_agent_discovery: false,
      },
      support_email: 'support@example.com',
      support_phone: '+2348000000000',
      updated_at: '2026-08-04T06:00:00.000Z',
    });

    expect(rpc).toHaveBeenCalledWith('get_user_merchant_context');
    expect(from).not.toHaveBeenCalled();
  });

  it('rejects a profile that lacks the concurrency token or does not match merchantId', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        merchant: {
          id: 'merchant-a',
          business_name: 'Merchant A',
          country: 'NG',
          site_description: null,
          support_email: null,
          support_phone: null,
          updated_at: null,
        },
        primaryDomain: null,
        staffAccess: {
          isStaff: false,
          isOwner: true,
          role: null,
          permissions: { full_access: { all: true } },
        },
      },
      error: null,
    });

    await expect(getMerchantSettingsSnapshot('merchant-a')).rejects.toThrow(
      'Store settings changed. Reload before saving again.'
    );

    rpc.mockResolvedValueOnce({
      data: {
        merchant: {
          id: 'merchant-b',
          business_name: 'Merchant B',
          updated_at: '2026-08-04T06:00:00.000Z',
        },
        primaryDomain: null,
        staffAccess: {
          isStaff: false,
          isOwner: true,
          role: null,
          permissions: { full_access: { all: true } },
        },
      },
      error: null,
    });

    await expect(getMerchantSettingsSnapshot('merchant-a')).rejects.toThrow(
      'Store settings changed. Reload before saving again.'
    );
  });
});
