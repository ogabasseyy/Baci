import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ProductCard } from '@/components/storefront/ogabassey/components/ProductCard';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { useCurrency } from '@/hooks/use-currency';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type { CachedMerchant } from '@/lib/cached-data';
import { CategoryPageMerchantShell } from './category-page-merchant-shell';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({
    alt,
    src,
  }: {
    alt?: string;
    src?: string;
  } & Record<string, unknown>) => (
    // biome-ignore lint/performance/noImgElement: image test double
    <img alt={alt ?? ''} src={src ?? ''} />
  ),
}));

vi.mock(
  '@/components/storefront/ogabassey/providers/v2-comparison-context',
  () => ({
    useV2Comparison: () => ({
      addToCompare: vi.fn(),
      isInCompare: () => false,
      removeFromCompare: vi.fn(),
    }),
  })
);

vi.mock('@/components/storefront/ogabassey/providers/v2-saved-context', () => ({
  useV2Saved: () => ({
    isSaved: () => false,
    toggleSaved: vi.fn(),
  }),
}));

const sampleMerchant = {
  id: 'merchant-1',
  business_name: 'OgaBassey',
  site_title: 'OgaBassey',
  site_tagline: 'Gadgets & Electronics',
  site_description: 'Phones, laptops, and accessories.',
  business_type: 'electronics',
  logo_url: 'https://cdn.ogabassey.com/logo.png',
  email: 'hello@ogabassey.com',
  phone: '+2341234567',
  country: 'NG',
  slug: 'ogabassey',
  business_address: 'Lagos, Nigeria',
  custom_domain: 'ogabassey.com',
  is_published: true,
  template_id: 'ogabassey',
  payout_currency: 'NGN',
  plan_tier: 'pro',
  premium_features: null,
} satisfies CachedMerchant;

const sampleProduct = {
  id: 'prod-1',
  name: 'iPhone 15 Pro',
  price: '₦1,250,000',
  image: 'https://cdn.ogabassey.com/iphone-15-pro.avif',
  description: 'Flagship smartphone',
  category: 'Phones',
  category_slug: 'phones',
  slug: 'iphone-15-pro',
  condition: 'New' as const,
};

function MerchantRoutingProbe() {
  const ctx = useMerchantSafe();
  return (
    <div data-testid="merchant-routing-probe">
      {ctx?.merchant?.slug}:{ctx?.routingMode}:{ctx?.basePath}
    </div>
  );
}

function MerchantSliceProbe() {
  const ctx = useMerchantSafe();
  const { currencyCode, currencySymbol } = useCurrency();
  return (
    <>
      <div data-testid="merchant-slice-probe">
        {JSON.stringify(ctx?.merchant ?? null)}
      </div>
      <div data-testid="merchant-currency-probe">
        {currencyCode}:{currencySymbol}
      </div>
    </>
  );
}

describe('CategoryPageMerchantShell', () => {
  it('seeds path prefix for SSR product cards inside an unhydrated layout shell', () => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CategoryPageMerchantShell
          merchant={sampleMerchant}
          storeSlug="ogabassey"
        >
          <MerchantRoutingProbe />
          <ProductCard
            isAdded={false}
            onAddToCart={vi.fn()}
            product={sampleProduct}
          />
        </CategoryPageMerchantShell>
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('merchant-routing-probe')).toHaveTextContent(
      'ogabassey:path:/ogabassey'
    );
    expect(
      screen.getByRole('link', { name: /Buy iPhone 15 Pro/i })
    ).toHaveAttribute('href', '/ogabassey/phones/iphone-15-pro');
  });

  it.each([
    'ogabassey.com',
    'ogabassey.usebaci.com',
  ])('keeps root-relative card links for domain identifier %s', (domainSlug) => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CategoryPageMerchantShell
          merchant={sampleMerchant}
          storeSlug={domainSlug}
        >
          <MerchantRoutingProbe />
          <ProductCard
            isAdded={false}
            onAddToCart={vi.fn()}
            product={sampleProduct}
          />
        </CategoryPageMerchantShell>
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('merchant-routing-probe')).toHaveTextContent(
      'ogabassey:domain:'
    );
    expect(
      screen.getByRole('link', { name: /Buy iPhone 15 Pro/i })
    ).toHaveAttribute('href', '/phones/iphone-15-pro');
  });

  it('prunes bloated storefront payload fields from the category shell merchant slice', () => {
    const richMerchant = {
      ...sampleMerchant,
      about_page: { story: 'Long merchant story' },
      faq_items: [{ question: 'Q?', answer: 'A.' }],
      hero_slides: [
        {
          id: 'slide-1',
          imageUrl: 'https://cdn.ogabassey.com/hero.jpg',
          headline: 'Featured',
          description: 'Flagship offers',
          cta: 'Shop',
        },
      ],
      mobile_hero_slides: [
        {
          id: 'slide-m1',
          imageUrl: 'https://cdn.ogabassey.com/hero-mobile.jpg',
          headline: 'Mobile Featured',
          description: 'Mobile offers',
          cta: 'View',
        },
      ],
      pages: { about: 'About HTML' },
      published_config: { google_site_verification: 'google-token' },
      feature_settings: { blog_enabled: true },
    } satisfies CachedMerchant;

    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CategoryPageMerchantShell
          merchant={richMerchant}
          storeSlug="ogabassey"
        >
          <MerchantSliceProbe />
        </CategoryPageMerchantShell>
      </StorefrontMerchantProvider>
    );

    const parsed = JSON.parse(
      screen.getByTestId('merchant-slice-probe').textContent ?? 'null'
    );
    expect(parsed).toEqual({
      id: 'merchant-1',
      user_id: '',
      business_name: 'OgaBassey',
      business_type: 'electronics',
      slug: 'ogabassey',
      country: 'NG',
      payout_currency: 'NGN',
    });
    expect(screen.getByTestId('merchant-currency-probe')).toHaveTextContent(
      'NGN:₦'
    );
  });

  it('inherits the full outer merchant snapshot once hydrated instead of shadowing it', () => {
    render(
      <StorefrontMerchantProvider
        loading={false}
        shellSnapshot={{
          merchant: {
            ...sampleMerchant,
            user_id: '',
            plan_tier: 'pro',
            premium_features: undefined,
            feature_settings: { blog_enabled: true },
          },
          routingMode: 'path',
          basePath: '/ogabassey',
          navigationCategories: [],
        }}
        slug="ogabassey"
      >
        <CategoryPageMerchantShell
          merchant={sampleMerchant}
          storeSlug="ogabassey"
        >
          <MerchantSliceProbe />
        </CategoryPageMerchantShell>
      </StorefrontMerchantProvider>
    );

    const parsed = JSON.parse(
      screen.getByTestId('merchant-slice-probe').textContent ?? 'null'
    );
    expect(parsed.feature_settings).toEqual({ blog_enabled: true });
    expect(parsed.custom_domain).toBe('ogabassey.com');
  });

  it('renders product links and currency immediately without an outer bridge', () => {
    render(
      <CategoryPageMerchantShell
        merchant={sampleMerchant}
        storeSlug="ogabassey"
      >
        <MerchantSliceProbe />
        <ProductCard
          isAdded={false}
          onAddToCart={vi.fn()}
          product={sampleProduct}
        />
      </CategoryPageMerchantShell>
    );

    expect(screen.getByTestId('merchant-currency-probe')).toHaveTextContent(
      'NGN:₦'
    );
    expect(
      screen.getByRole('link', { name: /Buy iPhone 15 Pro/i })
    ).toHaveAttribute('href', '/ogabassey/phones/iphone-15-pro');
  });
});
