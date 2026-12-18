import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';

vi.mock('next/dynamic', () => ({
  default: () => {
    return function DynamicSlot() {
      return <section aria-label="dynamic slot" />;
    };
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/ogabassey',
}));

vi.mock('./layout/navbar', () => ({
  OgabasseyNavbar: ({ storeSlug }: { storeSlug: string }) => (
    <nav aria-label="OgaBassey storefront">{storeSlug}</nav>
  ),
}));

vi.mock('./components/AdUnit', () => ({
  AdUnit: ({ placementKey }: { placementKey: string }) => (
    <aside aria-label={placementKey}>{placementKey}</aside>
  ),
}));

vi.mock('./components/deferred-shell-feature', () => ({
  DeferredShellFeature: ({
    fallback = null,
  }: {
    children: ReactNode;
    fallback?: ReactNode;
  }) => <section aria-label="deferred shell">{fallback}</section>,
}));

vi.mock('./components/GoogleAdManager', () => ({
  GoogleAdManager: () => <aside aria-label="Google Ad Manager" />,
}));

vi.mock('./components/Footer', () => {
  throw new Error('Full Footer must stay out of storefront-layout-chrome');
});

vi.mock('./components/chat/DeferredChatWidget', () => ({
  DeferredChatWidget: () => <aside aria-label="chat widget" />,
}));

vi.mock('./storefront-deferred-footer-chrome', () => ({
  StorefrontDeferredFooterChrome: ({ basePath }: { basePath: string }) => (
    <section aria-label="deferred footer commerce">
      <footer aria-label="Full storefront footer">
        <a href={`${basePath}/about`}>About Us</a>
      </footer>
    </section>
  ),
}));

vi.mock('./storefront-deferred-overlay-chrome', () => ({
  StorefrontDeferredOverlayChrome: () => (
    <section aria-label="deferred overlay chrome" />
  ),
}));

import { StorefrontChromeRuntime } from './storefront-chrome-runtime';

const merchantWithPublishablePolicies = {
  id: 'merchant-1',
  user_id: 'user-1',
  business_name: 'Ogabassey',
  business_type: 'electronics',
  template_id: 'ogabassey',
  trust_profile: {
    return_policy: { summary: 'Returns accepted within 7 days.' },
    shipping_policy: { summary: 'Ships nationwide.' },
    warranty_policy: { summary: 'Warranty applies to eligible devices.' },
  },
} as unknown as MerchantData;

const moneyCategories = [
  { name: 'Smartphones', slug: 'smartphones' },
  { name: 'Laptops', slug: 'laptops' },
  { name: 'Tablets', slug: 'tablets' },
  { name: 'Gaming', slug: 'gaming' },
  { name: 'Accessories', slug: 'accessories' },
];

describe('StorefrontChromeRuntime - SSR Semantic Footer Link Equity', () => {
  it('renders lightweight semantic footer links immediately without a fixed mobile bottom nav while deferring full footer commerce widgets', () => {
    render(
      <StorefrontChromeRuntime
        basePath="/ogabassey"
        merchant={merchantWithPublishablePolicies}
        section="footer"
      />
    );

    expect(
      screen.queryByRole('navigation', { name: /mobile footer/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: /shop categories/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('contentinfo', {
        name: /semantic storefront footer/i,
      })
    ).toContainElement(screen.getByRole('link', { name: /about us/i }));
    expect(screen.getByRole('link', { name: /all products/i })).toHaveAttribute(
      'href',
      '/ogabassey/products'
    );
    expect(
      screen.getByRole('link', { name: /swap \/ trade-in/i })
    ).toHaveAttribute('href', '/ogabassey/swap');
    expect(screen.getByRole('link', { name: /imei checker/i })).toHaveAttribute(
      'href',
      '/ogabassey/imei-check'
    );
    expect(screen.getByRole('link', { name: /repairs/i })).toHaveAttribute(
      'href',
      '/ogabassey/repairs'
    );
    expect(screen.getByRole('link', { name: /returns/i })).toHaveAttribute(
      'href',
      '/ogabassey/returns'
    );
    expect(screen.getByRole('link', { name: /shipping/i })).toHaveAttribute(
      'href',
      '/ogabassey/shipping'
    );
    expect(screen.getByRole('link', { name: /warranty/i })).toHaveAttribute(
      'href',
      '/ogabassey/warranty'
    );
    expect(
      screen.queryByRole('contentinfo', { name: /full storefront footer/i })
    ).not.toBeInTheDocument();
  });

  it('places crawlable Shop Categories nav with semantic ul/li ahead of utility & GMC policy links in SSR HTML', () => {
    render(
      <StorefrontChromeRuntime
        basePath=""
        merchant={merchantWithPublishablePolicies}
        navigationCategories={moneyCategories}
        section="footer"
      />
    );

    const fallbackFooter = screen.getByRole('contentinfo', {
      name: /semantic storefront footer/i,
    });
    expect(fallbackFooter).toHaveClass(
      'min-h-[968px]',
      'md:min-h-[628px]',
      'lg:min-h-[488px]'
    );

    const categoryNav = screen.getByRole('navigation', {
      name: 'Shop Categories',
    });
    const utilityNav = screen.getByRole('navigation', {
      name: 'Footer navigation',
    });

    expect(
      categoryNav.compareDocumentPosition(utilityNav) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const listItems = within(categoryNav).getAllByRole('listitem');
    expect(listItems).toHaveLength(5);

    for (const { name, slug } of moneyCategories) {
      const link = within(categoryNav).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `/${slug}`);
      expect(link).toHaveClass('min-h-6', 'min-w-6', 'justify-center');
    }

    const ssrHtml = renderToStaticMarkup(
      <StorefrontChromeRuntime
        basePath=""
        merchant={merchantWithPublishablePolicies}
        navigationCategories={moneyCategories}
        section="footer"
      />
    );
    expect(ssrHtml).toContain('aria-label="Shop Categories"');
    expect(ssrHtml.indexOf('href="/smartphones"')).toBeLessThan(
      ssrHtml.indexOf('href="/contact"')
    );
    expect(ssrHtml).toContain('href="/returns"');
    expect(ssrHtml).toContain('href="/shipping"');
    expect(ssrHtml).toContain('href="/warranty"');
    expect(ssrHtml).toContain('href="/terms"');
    expect(ssrHtml).toContain('href="/privacy"');
  });
});
