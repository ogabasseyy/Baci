import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { StorefrontRouteAppearance } from './storefront-route-appearance';

describe('StorefrontRouteAppearance', () => {
  it('wraps children with appearance scope classes for known Ogabassey identifiers', () => {
    for (const identifier of [
      OGABASSEY_TEMPLATE_ID,
      OGABASSEY_DOMAIN,
      `https://www.${OGABASSEY_DOMAIN.toUpperCase()}/`,
    ]) {
      const { container, unmount } = render(
        <StorefrontRouteAppearance identifier={identifier}>
          <main data-testid="content">Store</main>
        </StorefrontRouteAppearance>
      );

      const wrapper = container.firstElementChild;
      expect(wrapper?.tagName).toBe('DIV');
      expect(wrapper).toHaveClass(
        'storefront-theme-scope',
        'storefront-variant-ogabassey',
        'storefront-mode-system',
        'contents'
      );
      expect(screen.getByTestId('content')).toBeInTheDocument();
      unmount();
    }
  });

  it('returns children directly without wrapper div for unknown or empty identifiers', () => {
    for (const identifier of ['acme-store', '']) {
      const { container, unmount } = render(
        <StorefrontRouteAppearance identifier={identifier}>
          <main data-testid="content">Store</main>
        </StorefrontRouteAppearance>
      );

      expect(container.firstElementChild?.tagName).toBe('MAIN');
      expect(container.querySelector('.storefront-theme-scope')).toBeNull();
      unmount();
    }
  });
});
