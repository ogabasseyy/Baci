import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCachedDataTestHarness,
  type CachedDataTestHarness,
  getMockCreateClient,
  mockMerchant,
  resolvedStorefrontMerchantRpcResult,
} from '@/lib/cached-data.test-utils';

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: () => {
    const factory = getMockCreateClient();
    if (!factory) {
      throw new Error('CachedDataTestHarness not initialized');
    }
    return factory();
  },
}));

import { getCachedMerchant, getCachedMerchantById } from './cached-data';

describe('cached-data storefront_brand_settings projection', () => {
  let harness: CachedDataTestHarness;

  beforeEach(() => {
    harness = buildCachedDataTestHarness();
  });

  it('normalizes storefront_brand_settings from the public snapshot RPC and strips unknown keys', async () => {
    harness.mockRpc.mockResolvedValueOnce(
      resolvedStorefrontMerchantRpcResult({
        ...mockMerchant,
        is_published: true,
        storefront_brand_settings: {
          seo_title_separator: '—',
          condition_label_preset: 'nigerian_electronics',
          assistant_name: '  Ekaette  ',
          llms_summary: '   ',
          allow_agent_discovery: false,
          unexpected_secret: 'must-not-leak',
        } as unknown as typeof mockMerchant.storefront_brand_settings,
      })
    );

    const merchant = await getCachedMerchant('test-store');

    expect(merchant?.storefront_brand_settings).toEqual({
      seo_title_separator: '—',
      condition_label_preset: 'nigerian_electronics',
      assistant_name: 'Ekaette',
      allow_agent_discovery: false,
    });
  });

  it('redacts storefront_brand_settings for unpublished merchants', async () => {
    harness.mockRpc.mockResolvedValueOnce(
      resolvedStorefrontMerchantRpcResult({
        ...mockMerchant,
        is_published: false,
        storefront_brand_settings: {
          assistant_name: 'Draft Helper',
        },
      })
    );

    const merchant = await getCachedMerchant('test-store');

    expect(merchant?.storefront_brand_settings).toBeNull();
  });

  it('explicitly selects and normalizes storefront_brand_settings in getCachedMerchantById', async () => {
    harness.mockSingle.mockResolvedValueOnce({
      data: {
        ...mockMerchant,
        storefront_brand_settings: {
          seo_title_separator: '|',
          assistant_name: '  Concierge  ',
          unknown_key: 'dropped',
        },
      },
      error: null,
    });

    const merchant = await getCachedMerchantById(mockMerchant.id);

    const selectArg = harness.mockSelect.mock.calls[0]?.[0] as string;
    expect(selectArg).toContain('storefront_brand_settings');
    expect(selectArg).not.toContain('*');
    expect(merchant?.storefront_brand_settings).toEqual({
      seo_title_separator: '|',
      assistant_name: 'Concierge',
    });
  });
});
