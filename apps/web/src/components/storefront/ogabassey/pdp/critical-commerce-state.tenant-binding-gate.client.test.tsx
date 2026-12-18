import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Route } from 'next';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontCartProvider } from '@/hooks/cart/storefront-cart-provider';
import { useCart } from '@/hooks/cart';
import { createCriticalCartProduct } from './critical-cart-product';
import {
  OgabasseyPdpCriticalCommerceControls,
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalQuerySync,
} from './critical-commerce.client';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('../pages/product-details-page/assurance-default-note', () => ({
  AssuranceDefaultNote: () => null,
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/analytics/send-tracked-event', () => ({
  sendTrackedEvent: vi.fn().mockResolvedValue(undefined),
}));

const simpleProduct = createCriticalCartProduct({
  id: 'prod-binding-1',
  brand: 'Google',
  description: 'Pixel 9',
  gtin: '',
  name: 'Pixel 9',
  slug: 'pixel-9',
  price: 800_000,
  status: 'active',
  manage_stock: true,
  mpn: 'pixel-9',
  stock: 5,
  stock_quantity: 5,
  has_variants: false,
  image: 'https://cdn.ogabassey.com/core-assets/products/pixel-9.avif',
  imageHint: 'Pixel 9',
  imageLarge: 'https://cdn.ogabassey.com/core-assets/products/pixel-9.avif',
  variants: [],
  offers: [],
});

function CartCountProbe() {
  const { totalItems } = useCart();
  return <span data-testid="cart-items-count">{totalItems}</span>;
}

describe('OgabasseyPdpCriticalCommerceProvider tenant-binding purchase gate', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('keeps Add to cart in resolving state while cart awaitingTenantBinding is true even after query sync resolves, then allows adding once bound', async () => {
    const { rerender } = render(
      <StorefrontCartProvider awaitingTenantBinding merchantSlug={null}>
        <CartCountProbe />
        <OgabasseyPdpCriticalCommerceProvider
          awaitingQuerySelectionSync
          cartProduct={simpleProduct}
          variantCount={0}
        >
          <OgabasseyPdpCriticalQuerySync canonicalReset />
          <OgabasseyPdpCriticalCommerceControls
            cartHref={'/acme/cart' as Route}
            productName="Pixel 9"
          />
        </OgabasseyPdpCriticalCommerceProvider>
      </StorefrontCartProvider>
    );

    const addButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(addButton).toHaveAttribute('aria-disabled', 'true');
    expect(addButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(addButton);
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your cart...');
    expect(screen.getByTestId('cart-items-count')).toHaveTextContent('0');

    await act(async () => {
      rerender(
        <StorefrontCartProvider
          awaitingTenantBinding={false}
          merchantSlug="acme"
        >
          <CartCountProbe />
          <OgabasseyPdpCriticalCommerceProvider
            awaitingQuerySelectionSync
            cartProduct={simpleProduct}
            variantCount={0}
          >
            <OgabasseyPdpCriticalQuerySync canonicalReset />
            <OgabasseyPdpCriticalCommerceControls
              cartHref={'/acme/cart' as Route}
              productName="Pixel 9"
            />
          </OgabasseyPdpCriticalCommerceProvider>
        </StorefrontCartProvider>
      );
    });

    await waitFor(() => {
      const boundButton = screen.getByRole('button', { name: 'Add to cart' });
      expect(boundButton).not.toHaveAttribute('aria-disabled');
      expect(boundButton).not.toHaveAttribute('aria-busy');
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    await waitFor(() => {
      expect(screen.getByTestId('cart-items-count')).toHaveTextContent('1');
    });
  });
});
