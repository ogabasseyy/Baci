import { describe, expect, it } from 'vitest';
import { normalizeResolvedStorefrontCachedMerchantRow } from './normalize-storefront-cached-merchant-row';
import type { StorefrontMerchantSnapshotRow } from './storefront-merchant-snapshot';

function makeSnapshotRow(
  overrides: Partial<StorefrontMerchantSnapshotRow> = {}
): StorefrontMerchantSnapshotRow {
  return {
    custom_domain: 'shop.example.com',
    feature_settings: null,
    merchant_data: {
      id: 'merchant-1',
      slug: 'acme',
      business_name: 'Acme Store',
      payout_currency: 'NGN',
      is_published: true,
      email: 'owner@acme.example',
      phone: '+2348000000000',
      support_email: 'support@acme.example',
      storefront_brand_settings: {
        assistant_name: '  Acme Helper  ',
        allow_agent_discovery: true,
      },
    },
    ...overrides,
  };
}

describe('normalizeResolvedStorefrontCachedMerchantRow', () => {
  it('returns null for malformed merchant_data containers or missing id/slug', () => {
    expect(
      normalizeResolvedStorefrontCachedMerchantRow(
        makeSnapshotRow({ merchant_data: null })
      )
    ).toBeNull();
    expect(
      normalizeResolvedStorefrontCachedMerchantRow(
        makeSnapshotRow({
          merchant_data: [] as unknown as Record<string, unknown>,
        })
      )
    ).toBeNull();
    expect(
      normalizeResolvedStorefrontCachedMerchantRow(
        makeSnapshotRow({ merchant_data: { id: 'merchant-1' } })
      )
    ).toBeNull();
    expect(
      normalizeResolvedStorefrontCachedMerchantRow(
        makeSnapshotRow({ merchant_data: { slug: 'acme' } })
      )
    ).toBeNull();
  });

  it('normalizes published brand settings, preserves custom_domain, and applies default feature settings when null', () => {
    const merchant = normalizeResolvedStorefrontCachedMerchantRow(
      makeSnapshotRow()
    );

    expect(merchant).not.toBeNull();
    expect(merchant?.custom_domain).toBe('shop.example.com');
    expect(merchant?.storefront_brand_settings).toEqual({
      assistant_name: 'Acme Helper',
      allow_agent_discovery: true,
    });
    expect(merchant?.feature_settings).toMatchObject({
      merchant_id: 'merchant-1',
    });
  });

  it('fails closed when published storefront_brand_settings is corrupt', () => {
    const merchant = normalizeResolvedStorefrontCachedMerchantRow(
      makeSnapshotRow({
        merchant_data: {
          id: 'merchant-1',
          slug: 'acme',
          business_name: 'Acme Store',
          payout_currency: 'NGN',
          is_published: true,
          storefront_brand_settings: 'corrupt-string',
        },
      })
    );

    expect(merchant?.storefront_brand_settings).toEqual({
      allow_agent_discovery: false,
    });
  });

  it('redacts unpublished contact fields and nulls storefront_brand_settings when unpublished', () => {
    const merchant = normalizeResolvedStorefrontCachedMerchantRow(
      makeSnapshotRow({
        merchant_data: {
          id: 'merchant-2',
          slug: 'draft-shop',
          business_name: 'Draft Shop',
          payout_currency: 'NGN',
          is_published: false,
          email: 'private@draft.example',
          phone: '+2348011111111',
          support_email: 'support@draft.example',
          storefront_brand_settings: {
            assistant_name: 'Secret Draft Bot',
            allow_agent_discovery: true,
          },
        },
      })
    );

    expect(merchant?.storefront_brand_settings).toBeNull();
    expect(merchant?.email).toBe('');
    expect(merchant?.phone).toBe('');
    expect(merchant?.support_email).toBe('');
  });
});
