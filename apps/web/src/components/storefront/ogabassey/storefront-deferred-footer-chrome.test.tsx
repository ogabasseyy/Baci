import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryNavItem } from '@/lib/cached-categories';
import type { SemanticFooterLink } from './build-footer-category-links';

const mockUseMerchantSafe = vi.fn<
  () => { navigationCategories: CategoryNavItem[] } | null
>(() => null);

vi.mock('@/hooks/merchant/use-merchant', () => ({
  useMerchantSafe: () => mockUseMerchantSafe(),
}));

vi.mock('./components/AdUnit', () => ({
  AdUnit: ({ placementKey }: { placementKey: string }) => (
    <aside aria-label="Footer ad unit">{placementKey}</aside>
  ),
}));

vi.mock('./components/deferred-cart-sidebar', () => ({
  DeferredCartSidebar: () => (
    <div aria-label="Deferred cart sidebar" role="dialog" />
  ),
}));

vi.mock('./components/chat/DeferredChatWidget', () => ({
  DeferredChatWidget: () => <aside aria-label="Deferred chat widget" />,
}));

vi.mock('./components/Footer', () => ({
  Footer: ({
    categoryLinks,
    navigationCategories,
    storeSlug,
  }: {
    categoryLinks?: readonly SemanticFooterLink[];
    navigationCategories?: readonly CategoryNavItem[];
    storeSlug: string;
  }) => (
    <footer aria-label="Full storefront footer">
      {categoryLinks?.map(([label, path]) => (
        <a href={`${storeSlug}${path}`} key={path}>
          {label}
        </a>
      ))}
      {navigationCategories?.map((cat) => (
        <a href={`${storeSlug}/${cat.slug}`} key={cat.slug}>
          {cat.name}
        </a>
      ))}
      <a href={`${storeSlug}/about`}>About Us</a>
    </footer>
  ),
}));

import { StorefrontDeferredFooterChrome } from './storefront-deferred-footer-chrome';

describe('StorefrontDeferredFooterChrome', () => {
  beforeEach(() => {
    mockUseMerchantSafe.mockReset();
    mockUseMerchantSafe.mockReturnValue(null);
  });

  it('mounts the full footer with precomputed categoryLinks and ignores duplicate context categories', async () => {
    mockUseMerchantSafe.mockReturnValue({
      navigationCategories: [{ name: 'Stale Context', slug: 'stale-context' }],
    });

    render(
      <StorefrontDeferredFooterChrome
        basePath="/ogabassey"
        categoryLinks={[['Smartphones', '/smartphones']]}
      />
    );

    const footer = await screen.findByRole('contentinfo', {
      name: /full storefront footer/i,
    });
    expect(footer).toContainElement(
      screen.getByRole('link', { name: /about us/i })
    );
    expect(
      screen.getByRole('link', { name: 'Smartphones' })
    ).toHaveAttribute('href', '/ogabassey/smartphones');
    expect(
      screen.queryByRole('link', { name: 'Stale Context' })
    ).not.toBeInTheDocument();

    expect(
      await screen.findByRole('complementary', { name: /footer ad unit/i })
    ).toHaveTextContent('FOOTER_BANNER');
    expect(
      await screen.findByRole('dialog', { name: /deferred cart sidebar/i })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('complementary', {
        name: /deferred chat widget/i,
      })
    ).toBeInTheDocument();

    const adUnit = screen.getByRole('complementary', {
      name: /footer ad unit/i,
    });
    expect(
      adUnit.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('falls back to StorefrontMerchantProvider context categories when precomputed categoryLinks are omitted', async () => {
    mockUseMerchantSafe.mockReturnValue({
      navigationCategories: [{ name: 'Laptops', slug: 'laptops' }],
    });

    render(<StorefrontDeferredFooterChrome basePath="/ogabassey" />);

    expect(
      await screen.findByRole('link', { name: 'Laptops' })
    ).toHaveAttribute('href', '/ogabassey/laptops');
  });

  it('reserves the complete footer ad wrapper per breakpoint so content-visibility does not shift', async () => {
    render(<StorefrontDeferredFooterChrome basePath="/ogabassey" />);

    const adUnitWrapper = (
      await screen.findByRole('complementary', { name: /footer ad unit/i })
    ).parentElement;

    expect(adUnitWrapper).toHaveClass('min-h-[200px]');
    expect(adUnitWrapper).toHaveClass('[contain-intrinsic-size:1400px_200px]');
    expect(adUnitWrapper).toHaveClass('md:min-h-[350px]');
    expect(adUnitWrapper).toHaveClass(
      'md:[contain-intrinsic-size:1400px_350px]'
    );
    expect(adUnitWrapper).toHaveClass('content-auto');
  });

  it('omits FOOTER_BANNER when hideFooterAd is true while keeping footer commerce widgets', async () => {
    render(
      <StorefrontDeferredFooterChrome basePath="/ogabassey" hideFooterAd />
    );

    expect(
      await screen.findByRole('contentinfo', {
        name: /full storefront footer/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: /footer ad unit/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('dialog', { name: /deferred cart sidebar/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('complementary', { name: /deferred chat widget/i })
    ).toBeInTheDocument();
  });
});
