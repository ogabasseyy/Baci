import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockReadStorefrontMerchantSnapshot } = vi.hoisted(() => ({
  mockReadStorefrontMerchantSnapshot: vi.fn(),
}));
const mockMaybeSingle = vi.fn();
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: mockMaybeSingle,
};
query.select.mockReturnValue(query);
query.eq.mockReturnValue(query);

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: () => query,
  }),
}));
vi.mock('@/lib/storefront-merchant-snapshot', () => ({
  readStorefrontMerchantSnapshot: mockReadStorefrontMerchantSnapshot,
}));

import { cacheTag } from 'next/cache';
import { brandAuthorityPublicData } from '@/lib/storefront-category/brand-authority-public-data';

describe('brandAuthorityPublicData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
  });

  it('resolves only the public merchant fields needed by authority pages', async () => {
    mockReadStorefrontMerchantSnapshot.mockResolvedValue({
      status: 'found',
      value: {
        custom_domain: 'store.example',
        resolution_status: 'found',
        merchant_data: {
          business_name: 'Store',
          country: 'NG',
          id: 'merchant-1',
          payout_currency: 'NGN',
          slug: 'store',
        },
        feature_settings: null,
      },
    });

    await expect(
      brandAuthorityPublicData.getMerchant('STORE')
    ).resolves.toEqual({
      business_name: 'Store',
      country: 'NG',
      custom_domain: 'store.example',
      id: 'merchant-1',
      payout_currency: 'NGN',
      slug: 'store',
    });
    expect(mockReadStorefrontMerchantSnapshot).toHaveBeenCalledWith(
      expect.any(Object),
      'store'
    );
    expect(vi.mocked(cacheTag).mock.calls.flat()).toEqual(
      expect.arrayContaining([
        'merchant-id-merchant-1',
        'merchant-store',
        'merchant-slug-store',
        'domain-store.example',
      ])
    );
  });

  it('preserves trust_profile for published non-Ogabassey merchants and omits it when unpublished', async () => {
    const configuredTrustProfile = {
      return_policy: {
        window_days: 7,
        return_method: 'mail' as const,
        return_fees: 'customer_pays' as const,
      },
      shipping_policy: {
        shipping_fee_type: 'free' as const,
        regions: ['NG'],
        handling_days_min: 0,
        handling_days_max: 1,
        transit_days_min: 1,
        transit_days_max: 3,
      },
    };
    mockReadStorefrontMerchantSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        custom_domain: 'gadgetworld.ng',
        resolution_status: 'found',
        merchant_data: {
          business_name: 'Gadget World',
          country: 'NG',
          id: 'merchant-gw',
          is_published: true,
          payout_currency: 'NGN',
          slug: 'gadget-world',
          trust_profile: configuredTrustProfile,
        },
        feature_settings: null,
      },
    });

    await expect(
      brandAuthorityPublicData.getMerchant('gadget-world')
    ).resolves.toEqual({
      business_name: 'Gadget World',
      country: 'NG',
      custom_domain: 'gadgetworld.ng',
      id: 'merchant-gw',
      is_published: true,
      payout_currency: 'NGN',
      slug: 'gadget-world',
      trust_profile: configuredTrustProfile,
    });

    mockReadStorefrontMerchantSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        custom_domain: 'draft.example',
        resolution_status: 'found',
        merchant_data: {
          business_name: 'Draft Store',
          country: 'NG',
          id: 'merchant-2',
          is_published: false,
          payout_currency: 'NGN',
          slug: 'draft-store',
          trust_profile: configuredTrustProfile,
        },
        feature_settings: null,
      },
    });

    await expect(
      brandAuthorityPublicData.getMerchant('draft-store')
    ).resolves.toEqual({
      business_name: 'Draft Store',
      country: 'NG',
      custom_domain: 'draft.example',
      id: 'merchant-2',
      is_published: false,
      payout_currency: 'NGN',
      slug: 'draft-store',
    });
  });

  it('propagates boolean is_published when present in the merchant snapshot', async () => {
    mockReadStorefrontMerchantSnapshot.mockResolvedValue({
      status: 'found',
      value: {
        custom_domain: 'draft.example',
        resolution_status: 'found',
        merchant_data: {
          business_name: 'Draft Store',
          country: 'NG',
          id: 'merchant-2',
          is_published: false,
          payout_currency: 'NGN',
          slug: 'draft-store',
        },
        feature_settings: null,
      },
    });

    await expect(
      brandAuthorityPublicData.getMerchant('draft-store')
    ).resolves.toEqual({
      business_name: 'Draft Store',
      country: 'NG',
      custom_domain: 'draft.example',
      id: 'merchant-2',
      is_published: false,
      payout_currency: 'NGN',
      slug: 'draft-store',
    });
  });

  it('returns null when the bounded snapshot reader reports not found', async () => {
    mockReadStorefrontMerchantSnapshot.mockResolvedValue({
      status: 'not_found',
    });

    await expect(
      brandAuthorityPublicData.getMerchant('missing-store')
    ).resolves.toBeNull();
  });

  it.each([
    'images',
    `invalid-${'x'.repeat(300)}`,
  ])('rejects invalid merchant identifier %s before the cached RPC lookup', async (identifier) => {
    await expect(
      brandAuthorityPublicData.getMerchant(identifier)
    ).resolves.toBeNull();

    expect(mockReadStorefrontMerchantSnapshot).not.toHaveBeenCalled();
  });

  it('returns only active, valid public categories', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { id: 'category-1', is_active: true, name: 'Smartphones' },
      error: null,
    });

    await expect(
      brandAuthorityPublicData.getCategory('merchant-1', 'smartphones')
    ).resolves.toEqual({ id: 'category-1', name: 'Smartphones' });

    mockMaybeSingle.mockResolvedValueOnce({
      data: { id: 'category-1', is_active: false, name: 'Smartphones' },
      error: null,
    });
    await expect(
      brandAuthorityPublicData.getCategory('merchant-1', 'smartphones')
    ).resolves.toBeNull();
  });
});
