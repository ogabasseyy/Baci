import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSettings } from './save-settings';

const mockUpdateSocial = vi.fn();
vi.mock('@/hooks/merchant/update-social', () => ({
  updateSocial: (...args: unknown[]) => mockUpdateSocial(...args),
}));
const mockUpdateStorefrontProfile = vi.fn();
vi.mock('./update-storefront-profile', () => ({
  updateStorefrontProfile: (...args: unknown[]) =>
    mockUpdateStorefrontProfile(...args),
}));
const mockUpdateRegisteredAddress = vi.fn();
vi.mock('./update-registered-address', () => ({
  updateRegisteredAddress: (...args: unknown[]) =>
    mockUpdateRegisteredAddress(...args),
}));
const mockGetMerchantSettingsSnapshot = vi.fn();
vi.mock('./get-merchant-settings-snapshot', () => ({
  getMerchantSettingsSnapshot: (...args: unknown[]) =>
    mockGetMerchantSettingsSnapshot(...args),
}));

const profileBaseline = {
  business_name: 'Test Store',
  country: 'NG',
  phone: '+2348012345678',
  registered_address: {
    street: '',
    city: '',
    state: '',
    postal_code: '',
    country: '',
  },
  site_description: '',
  site_tagline: '',
  site_title: '',
  social_media_twitter: '',
  support_email: '',
  support_phone: '',
  updated_at: '2026-08-04T05:00:00.000Z',
};

describe('saveSettings storefront profile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantSettingsSnapshot.mockResolvedValue({
      ...profileBaseline,
      updated_at: '2026-08-04T06:00:00.000Z',
    });
  });

  it('persists changed public profile fields through the guarded OCC RPC', async () => {
    const updateMerchant = vi.fn();
    const toast = vi.fn();
    const setIsSaving = vi.fn();
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);

    await expect(
      saveSettings({
        data: {
          ...profileBaseline,
          site_description: 'Updated description',
          support_email: 'support@example.com',
          support_phone: '+2348000000000',
        },
        heroSlides: [],
        heroSlidesEdited: false,
        merchantId: 'merchant-1',
        profileBaseline,
        socialMedia: null,
        updateMerchant,
        reloadMerchant: vi.fn(),
        isCurrentSave: () => true,
        toast,
        setIsSaving,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        profileSaved: true,
        snapshot: expect.objectContaining({
          updated_at: '2026-08-04T06:00:00.000Z',
        }),
      })
    );

    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUpdatedAt: '2026-08-04T05:00:00.000Z',
      settings: {
        site_description: 'Updated description',
        support_email: 'support@example.com',
        support_phone: '+2348000000000',
      },
    });
    expect(updateMerchant).not.toHaveBeenCalled();
    expect(mockGetMerchantSettingsSnapshot).toHaveBeenCalledWith('merchant-1');
  });

  it('uses the stale captured profile token before any social or hero write', async () => {
    const updateMerchant = vi.fn();
    const toast = vi.fn();
    const setIsSaving = vi.fn();
    mockUpdateStorefrontProfile.mockRejectedValue(
      new Error('merchant_settings_conflict')
    );

    await expect(
      saveSettings({
        data: { ...profileBaseline, site_description: 'Updated description' },
        heroSlides: [{ id: 'hero' }] as never,
        heroSlidesEdited: true,
        merchantId: 'merchant-1',
        profileBaseline,
        socialMedia: { twitter: '@test' },
        updateMerchant,
        reloadMerchant: vi.fn(),
        isCurrentSave: () => true,
        toast,
        setIsSaving,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        error: expect.objectContaining({
          message: 'merchant_settings_conflict',
        }),
        profileSaved: false,
        socialSaved: false,
        heroSaved: false,
      })
    );

    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUpdatedAt: '2026-08-04T05:00:00.000Z',
      settings: { site_description: 'Updated description' },
    });
    expect(mockUpdateSocial).not.toHaveBeenCalled();
    expect(updateMerchant).not.toHaveBeenCalled();
    expect(mockGetMerchantSettingsSnapshot).not.toHaveBeenCalled();
  });

  it('stops before every write when a changed profile has no baseline token', async () => {
    const updateMerchant = vi.fn();
    const toast = vi.fn();
    const setIsSaving = vi.fn();

    await expect(
      saveSettings({
        data: { ...profileBaseline, site_description: 'Updated description' },
        heroSlides: [{ id: 'hero' }] as never,
        heroSlidesEdited: true,
        merchantId: 'merchant-1',
        profileBaseline: { ...profileBaseline, updated_at: undefined },
        socialMedia: { twitter: '@test' },
        updateMerchant,
        reloadMerchant: vi.fn(),
        isCurrentSave: () => true,
        toast,
        setIsSaving,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        error: expect.objectContaining({
          message: 'Store settings changed. Reload before saving again.',
        }),
        profileSaved: false,
        socialSaved: false,
        heroSaved: false,
      })
    );

    expect(mockUpdateStorefrontProfile).not.toHaveBeenCalled();
    expect(mockUpdateSocial).not.toHaveBeenCalled();
    expect(updateMerchant).not.toHaveBeenCalled();
  });

  it('returns the canonical snapshot and completed channels after a later partial failure', async () => {
    const updateMerchant = vi.fn();
    const toast = vi.fn();
    const setIsSaving = vi.fn();
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);
    mockUpdateSocial.mockRejectedValue(new Error('Social update failed'));
    mockGetMerchantSettingsSnapshot.mockResolvedValue({
      ...profileBaseline,
      site_description: 'Saved description',
      updated_at: '2026-08-04T06:00:00.000Z',
    });

    await expect(
      saveSettings({
        data: { ...profileBaseline, site_description: 'Saved description' },
        heroSlides: [],
        heroSlidesEdited: true,
        merchantId: 'merchant-1',
        profileBaseline,
        socialMedia: { twitter: '@test' },
        updateMerchant,
        reloadMerchant: vi.fn(),
        isCurrentSave: () => true,
        toast,
        setIsSaving,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        profileSaved: true,
        socialSaved: false,
        heroSaved: false,
        snapshot: {
          ...profileBaseline,
          site_description: 'Saved description',
          updated_at: '2026-08-04T06:00:00.000Z',
        },
        error: expect.objectContaining({ message: 'Social update failed' }),
      })
    );
    expect(mockGetMerchantSettingsSnapshot).toHaveBeenCalledWith('merchant-1');
    expect(updateMerchant).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({
      title: 'Settings Partially Saved',
      description: 'Saved your storefront profile, but Social update failed',
      variant: 'destructive',
    });
  });
  it('sends the business phone couriers call when the merchant changes it', async () => {
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);

    await saveSettings({
      data: { ...profileBaseline, phone: '+234 803 123 4567' },
      heroSlides: [],
      heroSlidesEdited: false,
      merchantId: 'merchant-1',
      profileBaseline,
      socialMedia: null,
      updateMerchant: vi.fn(),
      reloadMerchant: vi.fn(),
      isCurrentSave: () => true,
      toast: vi.fn(),
      setIsSaving: vi.fn(),
    });

    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUpdatedAt: '2026-08-04T05:00:00.000Z',
      settings: { phone: '+234 803 123 4567' },
    });
  });

  it('never clears the stored business phone when a submission omits it', async () => {
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);

    await saveSettings({
      data: {
        ...profileBaseline,
        phone: undefined as unknown as string,
        site_description: 'Updated description',
      },
      heroSlides: [],
      heroSlidesEdited: false,
      merchantId: 'merchant-1',
      profileBaseline,
      socialMedia: null,
      updateMerchant: vi.fn(),
      reloadMerchant: vi.fn(),
      isCurrentSave: () => true,
      toast: vi.fn(),
      setIsSaving: vi.fn(),
    });

    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: { site_description: 'Updated description' },
      })
    );
  });

  it('saves site_title, site_tagline, social_media.twitter, registered_address, and storefront_brand_settings through their dedicated channels', async () => {
    const updateMerchant = vi.fn().mockResolvedValue(undefined);
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);
    mockUpdateSocial.mockResolvedValue({ merchant: { id: 'merchant-1' } });
    mockUpdateRegisteredAddress.mockResolvedValue({
      merchant: { id: 'merchant-1' },
    });

    const richBaseline = {
      ...profileBaseline,
      registered_address: {
        street: '',
        city: '',
        state: '',
        postal_code: '',
        country: '',
      },
      site_tagline: '',
      site_title: '',
      social_media_twitter: '',
      storefront_brand_settings: {
        negotiation_processing_copy: 'Confirming the best desk price',
      },
    };

    const result = await saveSettings({
      brandSettings: {
        seo_title_separator: '—',
        condition_label_preset: 'nigerian_electronics',
        assistant_name: '  Ekaette  ',
        llms_summary: '   ',
        allow_agent_discovery: true,
      },
      brandSettingsEdited: true,
      data: {
        ...richBaseline,
        site_title: 'Ogabassey — Phones & Laptops',
        site_tagline: 'Authentic gadgets nationwide',
        social_media_twitter: '@ogabassey',
        registered_address: {
          street: '2 Olaide Tomori St',
          city: 'Ikeja',
          state: 'Lagos',
          postal_code: '100271',
          country: 'Nigeria',
        },
      },
      heroSlides: [],
      heroSlidesEdited: false,
      merchantId: 'merchant-1',
      profileBaseline: richBaseline,
      socialMedia: null,
      updateMerchant,
      reloadMerchant: vi.fn(),
      isCurrentSave: () => true,
      toast: vi.fn(),
      setIsSaving: vi.fn(),
    });

    expect(result.profileSaved).toBe(true);
    expect(result.socialSaved).toBe(true);
    expect(result.addressSaved).toBe(true);
    expect(result.brandSettingsSaved).toBe(true);
    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUpdatedAt: '2026-08-04T05:00:00.000Z',
      settings: {
        site_title: 'Ogabassey — Phones & Laptops',
        site_tagline: 'Authentic gadgets nationwide',
        storefront_brand_settings: {
          seo_title_separator: '—',
          condition_label_preset: 'nigerian_electronics',
          assistant_name: 'Ekaette',
          negotiation_processing_copy: 'Confirming the best desk price',
          allow_agent_discovery: true,
        },
      },
    });
    expect(mockUpdateSocial).toHaveBeenCalledWith('merchant-1', {
      twitter: '@ogabassey',
    });
    expect(mockUpdateRegisteredAddress).toHaveBeenCalledWith('merchant-1', {
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      postal_code: '100271',
      country: 'Nigeria',
    });
    expect(updateMerchant).not.toHaveBeenCalled();
  });

  it('requires a baseline OCC token when saving brand settings alone', async () => {
    const updateMerchant = vi.fn();
    const toast = vi.fn();

    const result = await saveSettings({
      brandSettings: { allow_agent_discovery: false },
      brandSettingsEdited: true,
      data: profileBaseline,
      heroSlides: [],
      heroSlidesEdited: false,
      merchantId: 'merchant-1',
      profileBaseline: { ...profileBaseline, updated_at: undefined },
      socialMedia: null,
      updateMerchant,
      reloadMerchant: vi.fn(),
      isCurrentSave: () => true,
      toast,
      setIsSaving: vi.fn(),
    });

    expect(result.brandSettingsSaved).toBeUndefined();
    expect(result.error?.message).toBe(
      'Store settings changed. Reload before saving again.'
    );
    expect(mockUpdateStorefrontProfile).not.toHaveBeenCalled();
    expect(updateMerchant).not.toHaveBeenCalled();
  });

  it('ignores brandSettingsEdited when brandSettings draft is undefined so existing opt-out and settings are never wiped', async () => {
    const updateMerchant = vi.fn();
    mockUpdateStorefrontProfile.mockResolvedValue(undefined);

    const baselineWithOptOut = {
      ...profileBaseline,
      storefront_brand_settings: {
        allow_agent_discovery: false,
        seo_title_separator: '-' as const,
        condition_label_preset: 'nigerian_electronics' as const,
        negotiation_processing_copy: 'Keep me',
      },
    };

    const result = await saveSettings({
      brandSettings: undefined,
      brandSettingsEdited: true,
      data: { ...baselineWithOptOut, site_title: 'Updated Title Only' },
      heroSlides: [],
      heroSlidesEdited: false,
      merchantId: 'merchant-1',
      profileBaseline: baselineWithOptOut,
      socialMedia: null,
      updateMerchant,
      reloadMerchant: vi.fn(),
      isCurrentSave: () => true,
      toast: vi.fn(),
      setIsSaving: vi.fn(),
    });

    expect(result.profileSaved).toBe(true);
    expect(result.brandSettingsSaved).toBeUndefined();
    expect(mockUpdateStorefrontProfile).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUpdatedAt: '2026-08-04T05:00:00.000Z',
      settings: {
        site_title: 'Updated Title Only',
      },
    });
  });
});
