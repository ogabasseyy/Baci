import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { render, screen, within } from '@testing-library/react';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/ogabassey',
}));

vi.mock('../components/deferred-shell-feature', () => ({
  DeferredShellFeature: ({
    fallback = null,
  }: {
    fallback?: React.ReactNode;
  }) => <>{fallback}</>,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    className,
    href,
    prefetch,
  }: {
    children: React.ReactNode;
    className?: string;
    href: string;
    prefetch?: boolean;
  }) => (
    <a
      className={className}
      data-prefetch={prefetch !== undefined ? String(prefetch) : undefined}
      href={href}
    >
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    height,
    src,
    width,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & {
    height: number;
    src: string;
    width: number;
  }) => (
    <img
      alt={alt}
      data-height={height}
      data-width={width}
      src={src}
      {...props}
    />
  ),
}));

vi.mock('./Logo', () => ({
  Logo: () => <span>Logo</span>,
}));

const mockBuildMerchantTrustProfile = vi.fn();
vi.mock(
  '@/lib/storefront-trust/build-merchant-trust-profile',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/lib/storefront-trust/build-merchant-trust-profile')
      >();

    return {
      ...actual,
      buildMerchantTrustProfile: (...args: unknown[]) =>
        mockBuildMerchantTrustProfile(...args),
    };
  }
);

vi.mock('@/lib/social', () => ({
  normalizeSocialUrl: (value: string | undefined) => value,
}));

import { StorefrontChromeRuntime } from '../storefront-chrome-runtime';
import { Footer } from './Footer';

const merchantFixture = {
  id: OGABASSEY_MERCHANT_ID,
  user_id: 'user-1',
  business_name: 'Ogabassey',
  business_type: 'electronics',
  social_media: {},
  email: 'support@ogabassey.com',
  phone: '+2348000000000',
  business_address: 'Lagos',
};

const moneyCategories = [
  { name: 'Phones', slug: 'phones' },
  { name: 'Smartphones', slug: 'smartphones' },
  { name: 'Laptops', slug: 'laptops' },
  { name: 'Tablets', slug: 'tablets' },
  { name: 'Gaming', slug: 'gaming' },
  { name: 'Accessories', slug: 'accessories' },
];

describe('Ogabassey Footer Navigation & SSR Parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildMerchantTrustProfile.mockReturnValue({
      returnPolicy: {
        summary: 'Returns',
        windowDays: 7,
        localRoute: '/returns',
      },
      shippingPolicy: {
        summary: 'Shipping',
        regions: ['Nigeria'],
        localRoute: '/shipping',
      },
      warrantyPolicy: {
        summary: 'Warranty',
        localRoute: '/warranty',
      },
      socialLinks: {},
      derivedLinks: {},
    });
  });

  it('includes core catalog and utility internal links in the Menu section and a screen-reader h2 landmark heading', () => {
    render(<Footer storeSlug="ogabassey" merchant={merchantFixture} />);

    expect(
      screen.queryByRole('navigation', { name: 'Shop Categories' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: /ogabassey footer/i })
    ).toHaveClass('sr-only');
    expect(screen.getByRole('link', { name: 'All Products' })).toHaveAttribute(
      'href',
      '/ogabassey/products'
    );
    expect(
      screen.getByRole('link', { name: 'Swap / Trade-in' })
    ).toHaveAttribute('href', '/ogabassey/swap');
    expect(screen.getByRole('link', { name: 'IMEI Checker' })).toHaveAttribute(
      'href',
      '/ogabassey/imei-check'
    );
  });

  it('renders Shop Categories nav ahead of Footer navigation and preserves 1:1 category href parity with SSR fallback HTML', () => {
    render(
      <Footer
        merchant={merchantFixture}
        navigationCategories={moneyCategories}
        storeSlug=""
      />
    );

    const categoryNav = screen.getByRole('navigation', {
      name: 'Shop Categories',
    });
    const footerNav = screen.getByRole('navigation', {
      name: 'Footer navigation',
    });

    expect(
      categoryNav.compareDocumentPosition(footerNav) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const hydratedHrefs = within(categoryNav)
      .getAllByRole('link')
      .map((link) => {
        expect(link).toHaveAttribute('data-prefetch', 'false');
        expect(link).toHaveClass('min-h-6', 'min-w-6', 'justify-center');
        return link.getAttribute('href');
      });

    expect(hydratedHrefs).toEqual([
      '/smartphones',
      '/laptops',
      '/tablets',
      '/gaming',
      '/accessories',
    ]);

    const ssrContainer = document.createElement('div');
    ssrContainer.innerHTML = renderToStaticMarkup(
      <StorefrontChromeRuntime
        basePath=""
        merchant={merchantFixture}
        navigationCategories={moneyCategories}
        section="footer"
      />
    );
    const ssrCategoryNav = ssrContainer.querySelector(
      'nav[aria-label="Shop Categories"]'
    );
    const ssrHrefs = Array.from(
      ssrCategoryNav?.querySelectorAll('a') ?? []
    ).map((anchor) => anchor.getAttribute('href'));

    expect(ssrHrefs).toEqual(hydratedHrefs);

    for (const policyName of [
      'Contact Us',
      'Terms of Service',
      'Privacy Policy',
      'Returns',
      'Shipping',
      'Warranty',
    ]) {
      expect(
        within(footerNav).getByRole('link', { name: policyName })
      ).toBeInTheDocument();
    }
  });

  it('renders only a non-electronics merchant catalog categories without electronics fallback leakage', () => {
    render(
      <Footer
        merchant={{
          ...merchantFixture,
          business_name: 'Lagos Couture',
          business_type: 'fashion',
        }}
        navigationCategories={[
          { name: 'Evening Gowns', slug: 'evening-gowns' },
          { name: 'Heels', slug: 'heels' },
        ]}
        storeSlug="lagos-couture"
      />
    );

    const categoryNav = screen.getByRole('navigation', {
      name: 'Shop Categories',
    });
    expect(
      within(categoryNav).getByRole('link', { name: 'Evening Gowns' })
    ).toHaveAttribute('href', '/lagos-couture/evening-gowns');
    expect(
      within(categoryNav).getByRole('link', { name: 'Heels' })
    ).toHaveAttribute('href', '/lagos-couture/heels');
    expect(
      screen.queryByRole('link', { name: /smartphones/i })
    ).not.toBeInTheDocument();
  });
});
