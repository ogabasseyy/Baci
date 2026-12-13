import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type {
  MerchantData,
  StorefrontShellSnapshot,
} from '@/hooks/merchant/types';

const mockPathname = vi.fn(() => '/ogabassey');

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    isHydrated: false,
    setIsCartOpen: vi.fn(),
    totalItems: 0,
  }),
  useCartSafe: () => ({
    isCartOpen: false,
    isHydrated: false,
    setIsCartOpen: vi.fn(),
    totalItems: 0,
  }),
}));

vi.mock('@/components/storefront/ogabassey/components/GoogleAdManager', () => ({
  GoogleAdManager: () => null,
}));

vi.mock('@/components/storefront/ogabassey/components/GadgetPattern', () => ({
  GadgetPattern: () => null,
}));

vi.mock('@/components/storefront/ogabassey/layout/logo', () => ({
  Logo: () => <span>Logo</span>,
}));

import { OgabasseyLayoutChrome } from '../storefront-layout-chrome';

const merchant = {
  id: 'merchant-ogabassey',
  user_id: '',
  business_name: 'OgaBassey',
  business_type: 'electronics',
  slug: 'ogabassey',
  template_id: 'ogabassey',
  is_published: true,
} as MerchantData;

describe('Ogabassey header SSR search availability', () => {
  beforeEach(() => {
    mockPathname.mockReturnValue('/ogabassey');
  });

  it('streams a usable native product search form without client hydration', async () => {
    const { renderToReadableStream } = await import('react-dom/server.edge');
    const stream = await renderToReadableStream(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <OgabasseyLayoutChrome
          basePath="/ogabassey"
          merchant={merchant}
          section="header"
        />
      </StorefrontMerchantProvider>
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    const document = new DOMParser().parseFromString(html, 'text/html');
    const form = document.querySelector('input[name="q"]')?.closest('form');
    expect(form?.getAttribute('action')).toBe('/ogabassey/search');
    expect(form?.getAttribute('method')).toBe('get');
  });

  it('renders native GET search forms while outer merchant context is still unhydrated', async () => {
    const { rerender } = render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <OgabasseyLayoutChrome
          basePath="/ogabassey"
          merchant={merchant}
          section="header"
        />
      </StorefrontMerchantProvider>
    );

    const productSearchInput = await screen.findByRole('searchbox', {
      name: 'Search products',
    });
    expect(productSearchInput).toHaveAttribute('name', 'q');
    expect(productSearchInput.closest('form')).toHaveAttribute(
      'action',
      '/ogabassey/search'
    );
    expect(productSearchInput.closest('form')).toHaveAttribute('method', 'get');

    mockPathname.mockReturnValue('/blog/buying-guide');
    rerender(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <OgabasseyLayoutChrome
          basePath=""
          merchant={merchant}
          section="header"
        />
      </StorefrontMerchantProvider>
    );

    // The persistent header searches the catalogue even on articles. The
    // custom-domain form must drop the previous path-based store prefix.
    const articleHeader = screen.getByRole('searchbox', {
      name: 'Search products',
    });
    expect(articleHeader).toHaveAttribute('name', 'q');
    expect(articleHeader.closest('form')).toHaveAttribute('method', 'get');
    expect(articleHeader.closest('form')).toHaveAttribute('action', '/search');
  });

  it('retains outer navigation categories after client bridge hydration', async () => {
    const user = userEvent.setup();
    const shellSnapshot: StorefrontShellSnapshot = {
      basePath: '/ogabassey',
      chatgptPixelId: null,
      merchant,
      navigationCategories: [
        {
          name: 'Phones',
          slug: 'phones',
        },
      ],
      routingMode: 'path',
    };

    render(
      <StorefrontMerchantProvider
        loading={false}
        shellSnapshot={shellSnapshot}
        slug="ogabassey"
      >
        <OgabasseyLayoutChrome
          basePath="/ogabassey"
          merchant={merchant}
          section="header"
        />
      </StorefrontMerchantProvider>
    );

    await user.click(
      await screen.findByRole('button', { name: /shop by category/i })
    );
    expect(await screen.findByRole('link', { name: 'Phones' })).toHaveAttribute(
      'href',
      '/ogabassey/smartphones'
    );
  });
});
