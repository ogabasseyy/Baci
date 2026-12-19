import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontSemanticFooterFallback } from './storefront-semantic-footer-fallback';

vi.mock('./components/AppStoreBadges', () => ({
  AppStoreBadges: () => <div data-testid="app-store-badges">App Badges</div>,
}));

describe('StorefrontSemanticFooterFallback', () => {
  it('renders baseline footer navigation, ad reservation, and omits Shop Categories and app badges when disabled', () => {
    render(
      <StorefrontSemanticFooterFallback
        basePath=" /ogabassey/ "
        links={[
          ['About Us', '/about'],
          ['Privacy Policy', '/privacy'],
        ]}
        showAppBadges={false}
      />
    );

    expect(screen.getByTestId('footer-ad-fallback-reserve')).toBeInTheDocument();
    const footer = screen.getByRole('contentinfo', {
      name: 'Semantic storefront footer',
    });
    expect(footer).not.toHaveAttribute('data-ogabassey-stamp');
    expect(footer.className).toContain('min-h-[900px]');
    expect(
      screen.queryByRole('navigation', { name: 'Shop Categories' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'About Us' })).toHaveAttribute(
      'href',
      '/ogabassey/about'
    );
    expect(screen.queryByTestId('app-store-badges')).not.toBeInTheDocument();
  });

  it('expands footer min-height when categoryLinks are provided, hides ad reserve when hideFooterAd is true, and renders AppStoreBadges', () => {
    render(
      <StorefrontSemanticFooterFallback
        basePath=""
        categoryLinks={[['Smartphones', '/smartphones']]}
        hideFooterAd
        links={[['All Products', '/products']]}
        showAppBadges
      />
    );

    expect(
      screen.queryByTestId('footer-ad-fallback-reserve')
    ).not.toBeInTheDocument();
    const footer = screen.getByRole('contentinfo', {
      name: 'Semantic storefront footer',
    });
    expect(footer).toHaveAttribute('data-ogabassey-stamp');
    expect(footer.className).toContain('min-h-[968px]');
    expect(
      screen.getByRole('navigation', { name: 'Shop Categories' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Smartphones' })).toHaveAttribute(
      'href',
      '/smartphones'
    );
    expect(screen.getByTestId('app-store-badges')).toBeInTheDocument();
  });
});
