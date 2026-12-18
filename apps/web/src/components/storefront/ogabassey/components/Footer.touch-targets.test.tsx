import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Footer } from './Footer';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
    className?: string;
  }) => (
    <a
      href={href}
      data-prefetch={prefetch !== undefined ? String(prefetch) : undefined}
      {...props}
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

const merchantFixture = {
  id: 'merchant-1',
  user_id: 'user-1',
  business_name: 'Ogabassey',
  business_type: 'electronics',
  social_media: {
    instagram: 'https://www.instagram.com/ogabasseyy',
    facebook: 'https://www.facebook.com/ogabasseyyy',
    tiktok: 'https://www.tiktok.com/@ogabasseyy',
    twitter: 'https://x.com/ogabasseyy',
    youtube: 'https://www.youtube.com/@ogabassey',
    linkedin: 'https://www.linkedin.com/company/ogabasseyy/',
  },
  email: 'support@ogabassey.com',
  phone: '+2348000000000',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
};

describe('Ogabassey Footer touch target contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildMerchantTrustProfile.mockReturnValue({
      returnPolicy: {
        summary: 'Returns accepted',
        windowDays: 7,
        localRoute: '/returns',
      },
      shippingPolicy: {
        summary: 'Ships nationwide',
        regions: ['Nigeria'],
        localRoute: '/shipping',
      },
      warrantyPolicy: {
        summary: '1 year warranty',
        localRoute: '/warranty',
      },
      socialLinks: {},
      derivedLinks: {},
    });
  });

  it('scopes all footer links inside .ogabassey-footer and gives nav, social, brand, and contact links 24x24px target classes', () => {
    const { container } = render(
      <Footer storeSlug="ogabassey" merchant={merchantFixture} />
    );
    const footer = container.querySelector('footer.ogabassey-footer');
    expect(footer).not.toBeNull();

    const navLinks = Array.from(footer?.querySelectorAll('nav a') ?? []);
    expect(navLinks.length).toBeGreaterThanOrEqual(11);
    for (const link of navLinks) {
      expect(link).toHaveClass(
        'inline-flex',
        'min-h-6',
        'min-w-6',
        'items-center',
        'justify-center'
      );
    }

    const socialLabels = [
      'Instagram',
      'Facebook',
      'TikTok',
      'X (formerly Twitter)',
      'YouTube',
      'LinkedIn',
    ];
    for (const label of socialLabels) {
      expect(screen.getByRole('link', { name: label })).toHaveClass(
        'inline-flex',
        'min-h-6',
        'min-w-6',
        'items-center',
        'justify-center'
      );
    }

    const addressLinks = Array.from(footer?.querySelectorAll('address a') ?? []);
    expect(addressLinks.length).toBeGreaterThanOrEqual(3);
    for (const link of addressLinks) {
      expect(link).toHaveClass('inline-block', 'min-h-6', 'min-w-6', 'leading-6');
    }

    const brandLink = footer?.querySelector('a[href="/ogabassey"]');
    expect(brandLink).toHaveClass('inline-flex', 'min-h-6', 'min-w-6', 'items-center');

    const allLinks = Array.from(footer?.querySelectorAll('a') ?? []);
    expect(allLinks.length).toBeGreaterThan(0);
    for (const link of allLinks) {
      expect(link).toHaveClass('min-h-6', 'min-w-6');
      const isAddressLink = Boolean(link.closest('address'));
      if (isAddressLink) {
        expect(link).toHaveClass('inline-block', 'leading-6');
      } else {
        expect(link).toHaveClass('inline-flex', 'items-center');
      }
    }
  });
});
