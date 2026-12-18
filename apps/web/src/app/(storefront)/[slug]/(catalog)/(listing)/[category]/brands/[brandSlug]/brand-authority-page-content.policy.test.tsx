import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockReadStorefrontMerchantSnapshot } = vi.hoisted(() => ({
  mockReadStorefrontMerchantSnapshot: vi.fn(),
}));

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({}),
}));
vi.mock('@/lib/storefront-merchant-snapshot', () => ({
  readStorefrontMerchantSnapshot: mockReadStorefrontMerchantSnapshot,
}));
vi.mock(
  '@/app/(storefront)/[slug]/(catalog)/(listing)/products/product-index-card',
  () => ({
    ProductIndexCard: ({ product }: { product: { name: string } }) => (
      <div>{product.name}</div>
    ),
  })
);
vi.mock('@/lib/sanitize-json-ld', () => ({
  safeJsonLdStringify: (value: unknown) => JSON.stringify(value),
}));

import { brandAuthorityPublicData } from '@/lib/storefront-category/brand-authority-public-data';
import {
  BrandAuthorityPageContent,
  type BrandAuthorityPageContentModel,
} from './brand-authority-page-content';

const basePage: Omit<BrandAuthorityPageContentModel, 'merchant'> = {
  canonicalUrl: 'https://gadgetworld.ng/smartphones/brands/samsung',
  heading: 'Samsung Phones and Prices in Nigeria',
  intro: 'Compare active Samsung phones.',
  categoryName: 'Smartphones',
  categoryUrl: 'https://gadgetworld.ng/smartphones',
  brand: { displayName: 'Samsung' },
  breadcrumbItems: [
    { name: 'Gadget World', url: 'https://gadgetworld.ng' },
    { name: 'Smartphones', url: 'https://gadgetworld.ng/smartphones' },
    {
      name: 'Samsung',
      url: 'https://gadgetworld.ng/smartphones/brands/samsung',
    },
  ],
  pathPrefix: '',
  products: [
    {
      id: 'product-1',
      name: 'Samsung Galaxy A56',
      slug: 'samsung-galaxy-a56',
      description: 'Galaxy phone',
      image: 'https://cdn.example.com/a56.jpg',
      category: 'Smartphones',
      category_slug: 'smartphones',
      brand: 'Samsung',
      price: 450_000,
      condition: 'new',
      stock: 4,
      manage_stock: true,
      availability: 'InStock',
      has_condition_offers: false,
    },
  ],
  guideLinks: [],
};

describe('BrandAuthorityPageContent non-Ogabassey merchant Offer policies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emits configured return and free-shipping Offer policies preserved through brandAuthorityPublicData', async () => {
    mockReadStorefrontMerchantSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        custom_domain: 'gadgetworld.ng',
        resolution_status: 'found',
        feature_settings: null,
        merchant_data: {
          business_name: 'Gadget World',
          country: 'NG',
          id: 'merchant-gw',
          is_published: true,
          payout_currency: 'NGN',
          slug: 'gadget-world',
          trust_profile: {
            return_policy: {
              window_days: 7,
              return_method: 'mail',
              return_fees: 'customer_pays',
            },
            shipping_policy: {
              shipping_fee_type: 'free',
              regions: ['NG'],
              handling_days_min: 0,
              handling_days_max: 1,
              transit_days_min: 1,
              transit_days_max: 3,
            },
          },
        },
      },
    });

    const merchant = await brandAuthorityPublicData.getMerchant('gadget-world');
    expect(merchant).not.toBeNull();
    if (!merchant) return;

    const { container } = render(
      <BrandAuthorityPageContent page={{ ...basePage, merchant }} />
    );
    const itemList = Array.from(
      container.querySelectorAll('script[type="application/ld+json"]')
    )
      .map((script) => JSON.parse(script.textContent ?? '{}'))
      .find((entry) => entry['@type'] === 'ItemList');

    expect(itemList?.itemListElement?.[0]?.item?.offers).toMatchObject({
      '@type': 'Offer',
      price: 450_000,
      priceCurrency: 'NGN',
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'NG',
        returnPolicyCountry: 'NG',
        returnPolicyCategory:
          'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: 7,
        returnMethod: 'https://schema.org/ReturnByMail',
        returnFees: 'https://schema.org/ReturnShippingFees',
      },
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'NGN' },
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'NG' },
      },
    });
  });

  it('omits Offer return and shipping policies when a non-Ogabassey merchant has no configured trust_profile', async () => {
    mockReadStorefrontMerchantSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        custom_domain: 'gadgetworld.ng',
        resolution_status: 'found',
        feature_settings: null,
        merchant_data: {
          business_name: 'Gadget World',
          country: 'NG',
          id: 'merchant-gw',
          is_published: true,
          payout_currency: 'NGN',
          slug: 'gadget-world',
          trust_profile: null,
        },
      },
    });

    const merchant = await brandAuthorityPublicData.getMerchant('gadget-world');
    expect(merchant).not.toBeNull();
    if (!merchant) return;

    const { container } = render(
      <BrandAuthorityPageContent page={{ ...basePage, merchant }} />
    );
    const itemList = Array.from(
      container.querySelectorAll('script[type="application/ld+json"]')
    )
      .map((script) => JSON.parse(script.textContent ?? '{}'))
      .find((entry) => entry['@type'] === 'ItemList');
    const offer = itemList?.itemListElement?.[0]?.item?.offers;

    expect(offer).toMatchObject({
      '@type': 'Offer',
      price: 450_000,
      priceCurrency: 'NGN',
    });
    expect(offer).not.toHaveProperty('hasMerchantReturnPolicy');
    expect(offer).not.toHaveProperty('shippingDetails');
  });
});
