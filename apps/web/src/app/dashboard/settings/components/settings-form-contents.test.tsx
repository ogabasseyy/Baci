import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const updateMerchant = vi.hoisted(() => vi.fn());
const saveSettings = vi.hoisted(() => vi.fn());
const refreshMerchantSettingsSnapshot = vi.hoisted(() => vi.fn());
const lastSocialCardSyncState = vi.hoisted(() => ({
  current: undefined as unknown,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({ reloadMerchant: vi.fn(), updateMerchant }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/app/dashboard/settings/favicon-upload', () => ({
  FaviconUpload: () => null,
}));
vi.mock('@/components/dashboard/dashboard-ad-unit', () => ({
  DashboardAdUnit: () => null,
}));
vi.mock('./hero-carousel-card', () => ({
  HeroCarouselCard: ({
    onSlidesChange,
  }: {
    onSlidesChange: (slides: Array<{ id: string }>) => void;
  }) => (
    <button
      type="button"
      onClick={() => onSlidesChange([{ id: 'newer-hero-slide' }])}
    >
      Edit hero slides
    </button>
  ),
}));
vi.mock('./social-media-card', () => ({
  SocialMediaCard: ({
    merchantId,
    onMerchantMutationSaved,
    onSocialMediaChange,
    syncState,
  }: {
    merchantId: string;
    onMerchantMutationSaved: (merchantId: string) => Promise<void>;
    onSocialMediaChange: (socialMedia: Record<string, string>) => void;
    syncState?: unknown;
  }) => {
    lastSocialCardSyncState.current = syncState;
    return (
      <>
        <button
          type="button"
          onClick={() => {
            onSocialMediaChange({ twitter: '@newer-draft' });
            void onMerchantMutationSaved(merchantId);
          }}
        >
          Edit social links
        </button>
        <button
          type="button"
          onClick={() => {
            onSocialMediaChange({
              twitter: '@old-handle',
              instagram: '@newer-ig',
            });
          }}
        >
          Edit Instagram link
        </button>
      </>
    );
  },
}));
vi.mock('./refresh-merchant-settings-snapshot', () => ({
  refreshMerchantSettingsSnapshot: (...args: unknown[]) =>
    refreshMerchantSettingsSnapshot(...args),
}));
vi.mock('./save-settings', () => ({
  saveSettings: (...args: unknown[]) => saveSettings(...args),
}));
vi.mock('./store-features-card', () => ({ StoreFeaturesCard: () => null }));
vi.mock('./branding-card', () => ({
  BrandingCard: ({
    onColorChange,
  }: {
    onColorChange: (role: 'primary', color: string) => void;
  }) => (
    <button type="button" onClick={() => onColorChange('primary', '#13579b')}>
      Change primary color
    </button>
  ),
}));

import { SettingsFormContents } from './settings-form-contents';

const merchant: CachedMerchant = {
  id: 'merchant-a',
  business_name: 'Merchant A',
  site_title: '',
  site_tagline: '',
  site_description: '',
  business_type: 'FASHION',
  logo_url: '',
  phone: '',
  email: '',
  slug: 'merchant-a',
  business_address: '',
  payout_currency: 'NGN',
  is_published: true,
  template_id: 'default',
  plan_tier: 'free',
  premium_features: null,
  brand_colors: {
    accent: '#ff0000',
    background: '#ffffff',
    primary: '#000000',
  },
};

describe('SettingsFormContents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    refreshMerchantSettingsSnapshot.mockResolvedValue(undefined);
  });

  it('preserves newer profile, social, and hero drafts after an in-flight save resolves', async () => {
    const savedProfileResult = {
      heroSaved: false,
      profileSaved: true,
      socialSaved: false,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        site_description: 'Submitted description',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-04T06:00:00.000Z',
      },
    };
    let resolveSave: ((result: typeof savedProfileResult) => void) | undefined;
    saveSettings.mockReturnValueOnce(
      new Promise<typeof savedProfileResult>((resolve) => {
        resolveSave = resolve;
      })
    );

    render(
      <SettingsFormContents
        initialMerchant={merchant}
        initialBlogEnabled={false}
      />
    );
    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'Submitted description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'Newer description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit social links' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit hero slides' }));
    resolveSave?.(savedProfileResult);

    await waitFor(() => {
      expect(screen.getByLabelText('Store description')).toHaveValue(
        'Newer description'
      );
    });

    saveSettings.mockResolvedValueOnce({
      heroSaved: true,
      profileSaved: true,
      socialSaved: true,
      snapshot: {
        ...savedProfileResult.snapshot,
        site_description: 'Newer description',
        updated_at: '2026-08-04T07:00:00.000Z',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(saveSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            site_description: 'Newer description',
          }),
          profileBaseline: expect.objectContaining({
            site_description: 'Submitted description',
            updated_at: '2026-08-04T06:00:00.000Z',
          }),
          heroSlidesEdited: true,
          socialMedia: { twitter: '@newer-draft' },
        })
      );
    });
  });

  it('prefills the shared storefront-profile fields from the selected merchant', () => {
    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          site_description: 'Quality products for everyday life.',
          support_email: 'support@example.com',
          support_phone: '+2348000000000',
        }}
        initialBlogEnabled={false}
      />
    );

    expect(screen.getByLabelText('Store description')).toHaveValue(
      'Quality products for everyday life.'
    );
    expect(screen.getByLabelText('Public support email')).toHaveValue(
      'support@example.com'
    );
    expect(screen.getByLabelText('Public support phone')).toHaveValue(
      '+2348000000000'
    );
  });

  it('adopts the canonical profile after a social-only save when profile fields are untouched', async () => {
    saveSettings.mockResolvedValueOnce({
      heroSaved: false,
      profileSaved: false,
      socialSaved: true,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        site_description: 'Canonical description',
        support_email: 'support@example.com',
        support_phone: '+2348000000000',
        updated_at: '2026-08-04T06:00:00.000Z',
      },
    });

    render(
      <SettingsFormContents
        initialMerchant={merchant}
        initialBlogEnabled={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit social links' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Store description')).toHaveValue(
        'Canonical description'
      );
    });
  });

  it('saves a changed brand colour through the selected merchant scope', async () => {
    updateMerchant.mockResolvedValueOnce(undefined);

    render(
      <SettingsFormContents
        initialMerchant={merchant}
        initialBlogEnabled={false}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Change primary color' })
    );

    await waitFor(() => {
      expect(updateMerchant).toHaveBeenCalledWith(
        {
          brand_colors: {
            accent: '#ff0000',
            background: '#ffffff',
            primary: '#13579b',
          },
        },
        { merchantId: 'merchant-a', skipReload: true }
      );
    });
  });

  it('uses the refreshed OCC baseline after its own social autosave', async () => {
    refreshMerchantSettingsSnapshot.mockResolvedValueOnce({
      business_name: 'Merchant A',
      country: 'NG',
      site_description: '',
      support_email: '',
      support_phone: '',
      updated_at: '2026-08-05T08:00:00.000Z',
    });
    saveSettings.mockResolvedValueOnce({ snapshot: undefined });
    render(
      <SettingsFormContents
        initialMerchant={merchant}
        initialBlogEnabled={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit social links' }));
    await waitFor(() =>
      expect(refreshMerchantSettingsSnapshot).toHaveBeenCalledWith('merchant-a')
    );
    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'Updated after social save' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(saveSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          profileBaseline: expect.objectContaining({
            updated_at: '2026-08-05T08:00:00.000Z',
          }),
        })
      )
    );
  });

  it('submits brand voice and AI discovery edits through saveSettings', async () => {
    saveSettings.mockResolvedValueOnce({
      brandSettingsSaved: true,
      heroSaved: false,
      profileSaved: false,
      socialSaved: false,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: '',
        storefront_brand_settings: {
          seo_title_separator: '—',
          condition_label_preset: 'nigerian_electronics',
          assistant_name: 'Ekaette',
          allow_agent_discovery: false,
        },
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T09:00:00.000Z',
      },
    });

    render(
      <SettingsFormContents
        initialMerchant={merchant}
        initialBlogEnabled={false}
      />
    );

    fireEvent.change(screen.getByLabelText('SEO title separator'), {
      target: { value: '—' },
    });
    fireEvent.change(screen.getByLabelText('Product condition labels'), {
      target: { value: 'nigerian_electronics' },
    });
    fireEvent.change(screen.getByLabelText('Assistant name'), {
      target: { value: 'Ekaette' },
    });
    fireEvent.click(
      screen.getByRole('switch', { name: 'Allow AI agent discovery' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(saveSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          brandSettingsEdited: true,
          brandSettings: expect.objectContaining({
            seo_title_separator: '—',
            condition_label_preset: 'nigerian_electronics',
            assistant_name: 'Ekaette',
            allow_agent_discovery: false,
          }),
        })
      )
    );
  });

  it('synchronizes SocialMediaCard after saving Twitter from StorefrontProfileFields', async () => {
    lastSocialCardSyncState.current = undefined;
    saveSettings.mockResolvedValueOnce({
      heroSaved: false,
      profileSaved: false,
      socialSaved: true,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: '',
        social_media: {
          twitter: '@fresh-handle',
          instagram: '@existing-ig',
        },
        social_media_twitter: '@fresh-handle',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T10:00:00.000Z',
      },
    });

    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          social_media: { twitter: '@old-handle', instagram: '@existing-ig' },
        }}
        initialBlogEnabled={false}
      />
    );

    fireEvent.change(screen.getByLabelText('X (Twitter) handle'), {
      target: { value: '@fresh-handle' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(lastSocialCardSyncState.current).toEqual({
        mode: 'replace',
        values: {
          twitter: '@fresh-handle',
          instagram: '@existing-ig',
        },
        version: 1,
      })
    );
  });

  it('preserves unsaved registered address and Twitter edits when profile save succeeds but later channels fail', async () => {
    saveSettings.mockResolvedValueOnce({
      addressSaved: false,
      error: new Error('Address save failed'),
      heroSaved: false,
      profileSaved: true,
      socialSaved: false,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        registered_address: {
          street: '1 Old Street',
          city: 'Ikeja',
          state: 'Lagos',
          postal_code: '100001',
          country: 'Nigeria',
        },
        site_description: 'Saved description',
        site_tagline: '',
        site_title: '',
        social_media_twitter: '@old-twitter',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T11:00:00.000Z',
      },
    });

    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          registered_address: {
            street: '1 Old Street',
            city: 'Ikeja',
            state: 'Lagos',
            postal_code: '100001',
            country: 'Nigeria',
          },
          social_media: { twitter: '@old-twitter' },
        }}
        initialBlogEnabled={false}
      />
    );

    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'Saved description' },
    });
    fireEvent.change(screen.getByLabelText('X (Twitter) handle'), {
      target: { value: '@unsaved-twitter' },
    });
    fireEvent.change(screen.getByLabelText('Street address'), {
      target: { value: '12 Marina Road' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));

    await waitFor(() => {
      expect(screen.getByLabelText('Store description')).toHaveValue(
        'Saved description'
      );
      expect(screen.getByLabelText('X (Twitter) handle')).toHaveValue(
        '@unsaved-twitter'
      );
      expect(screen.getByLabelText('Street address')).toHaveValue(
        '12 Marina Road'
      );
    });
  });

  it('does not overwrite a SocialMediaCard Twitter edit made while Save Changes is in flight', async () => {
    lastSocialCardSyncState.current = undefined;
    let resolveSave!: (value: Record<string, unknown>) => void;
    saveSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          social_media: { twitter: '@old-handle', instagram: '@existing-ig' },
        }}
        initialBlogEnabled={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));

    // Edit Twitter inside SocialMediaCard while Save Changes is still in flight.
    fireEvent.click(screen.getByRole('button', { name: 'Edit social links' }));

    resolveSave({
      heroSaved: false,
      profileSaved: false,
      socialSaved: true,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: '',
        social_media: {
          twitter: '@stale-saved-handle',
          instagram: '@existing-ig',
        },
        social_media_twitter: '@stale-saved-handle',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T12:00:00.000Z',
      },
    });

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(lastSocialCardSyncState.current).toBeUndefined();
  });

  it('syncs saved Twitter in twitter-only mode when only Instagram changed while Save Changes was in flight', async () => {
    lastSocialCardSyncState.current = undefined;
    let resolveSave!: (value: Record<string, unknown>) => void;
    saveSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          social_media: { twitter: '@old-handle', instagram: '@existing-ig' },
        }}
        initialBlogEnabled={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));

    // Edit Instagram (leaving Twitter untouched) while Save Changes is in flight.
    fireEvent.click(
      screen.getByRole('button', { name: 'Edit Instagram link' })
    );

    resolveSave({
      heroSaved: false,
      profileSaved: false,
      socialSaved: true,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: '',
        social_media: {
          twitter: '@fresh-saved-handle',
          instagram: '@existing-ig',
        },
        social_media_twitter: '@fresh-saved-handle',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T12:01:00.000Z',
      },
    });

    await waitFor(() =>
      expect(lastSocialCardSyncState.current).toEqual({
        mode: 'twitter-only',
        values: {
          twitter: '@fresh-saved-handle',
          instagram: '@existing-ig',
        },
        version: 1,
      })
    );
  });

  it('reconciles saved Twitter in React Hook Form while preserving an unrelated in-flight description edit', async () => {
    let resolveFirstSave!: (value: Record<string, unknown>) => void;
    saveSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstSave = resolve;
        })
    );
    saveSettings.mockResolvedValueOnce({
      heroSaved: false,
      profileSaved: true,
      socialSaved: false,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: 'In-flight description edit',
        social_media: { twitter: '@newer-draft' },
        social_media_twitter: '@newer-draft',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T12:02:00.000Z',
      },
    });

    render(
      <SettingsFormContents
        initialMerchant={{
          ...merchant,
          social_media: { twitter: '@old-handle' },
        }}
        initialBlogEnabled={false}
      />
    );

    // Change Twitter in Social Media card and start saving.
    fireEvent.click(screen.getByRole('button', { name: 'Edit social links' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));

    // Edit an unrelated profile field while the save is still in flight.
    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'In-flight description edit' },
    });

    resolveFirstSave({
      heroSaved: false,
      profileSaved: false,
      socialSaved: true,
      snapshot: {
        business_name: 'Merchant A',
        country: 'NG',
        phone: '',
        site_description: '',
        social_media: { twitter: '@newer-draft' },
        social_media_twitter: '@newer-draft',
        support_email: '',
        support_phone: '',
        updated_at: '2026-08-05T12:01:00.000Z',
      },
    });

    await waitFor(() =>
      expect(screen.getByLabelText('X (Twitter) handle')).toHaveValue(
        '@newer-draft'
      )
    );
    expect(screen.getByLabelText('Store description')).toHaveValue(
      'In-flight description edit'
    );

    // Subsequent save must submit the reconciled Twitter handle, not '@old-handle'.
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(2));
    expect(saveSettings.mock.calls[1]?.[0]).toMatchObject({
      data: expect.objectContaining({
        site_description: 'In-flight description edit',
        social_media_twitter: '@newer-draft',
      }),
      profileBaseline: expect.objectContaining({
        social_media_twitter: '@newer-draft',
      }),
    });
  });
});
