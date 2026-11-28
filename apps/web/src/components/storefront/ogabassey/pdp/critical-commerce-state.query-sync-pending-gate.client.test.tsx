import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Route } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCriticalCartProduct } from './critical-cart-product';
import {
  OgabasseyPdpCriticalCommerceControls,
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalQuerySync,
} from './critical-commerce.client';

const cartMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  cart: [] as Array<Record<string, unknown>>,
  removeFromCart: vi.fn(),
  updateQuantity: vi.fn(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: cartMocks.addToCart,
    cart: cartMocks.cart,
    removeFromCart: cartMocks.removeFromCart,
    sharedCartEnabled: false,
    updateQuantity: cartMocks.updateQuantity,
  }),
}));

vi.mock('../pages/product-details-page/assurance-default-note', () => ({
  AssuranceDefaultNote: () => null,
}));

const offerProduct = createCriticalCartProduct({
  id: 'prod-offer',
  brand: 'Google',
  description: 'Pixel 9 Pro',
  gtin: '',
  name: 'Pixel 9 Pro',
  slug: 'pixel-9-pro',
  price: 900_000,
  status: 'active',
  manage_stock: true,
  mpn: 'pixel-9-pro',
  stock: 5,
  stock_quantity: 5,
  has_variants: false,
  image: 'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro.avif',
  imageHint: 'Pixel 9 Pro',
  imageLarge: 'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro.avif',
  variants: [],
  offers: [
    {
      id: 'offer-used',
      condition: 'used',
      price: 720_000,
      stock_quantity: 2,
    },
  ],
});

describe('OgabasseyPdpCriticalCommerceProvider pending query-sync gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cartMocks.cart = [];
  });

  it('blocks Add to cart and hides In Cart steppers until query sync settles', () => {
    cartMocks.cart = [
      {
        cartItemId: 'prod-offer::condition=new',
        condition: 'new',
        id: 'prod-offer',
        quantity: 2,
      },
    ];

    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceProvider
        awaitingQuerySelectionSync
        cartProduct={offerProduct}
        variantCount={0}
      >
        <OgabasseyPdpCriticalCommerceControls
          cartHref={'/cart' as Route}
          productName="Pixel 9 Pro"
        />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    const addButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(addButton).toHaveAttribute('aria-disabled', 'true');
    expect(addButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('In Cart')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(addButton);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Confirming selected option availability...'
    );

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          awaitingQuerySelectionSync
          cartProduct={offerProduct}
          variantCount={0}
        >
          <OgabasseyPdpCriticalQuerySync
            initialOfferId="offer-used"
            routeOfferMissing={false}
          />
          <OgabasseyPdpCriticalCommerceControls
            cartHref={'/cart' as Route}
            productName="Pixel 9 Pro"
          />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    const unlockedButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(unlockedButton).not.toHaveAttribute('aria-disabled');
    expect(unlockedButton).not.toHaveAttribute('aria-busy');
    fireEvent.click(unlockedButton);
    expect(cartMocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'prod-offer',
        price: 720_000,
      }),
      1,
      expect.objectContaining({
        condition: 'used',
        offerId: 'offer-used',
      })
    );
  });

  it('transitions cleanly from resolving-selection to offer-missing without allowing parent purchase', () => {
    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceProvider
        awaitingQuerySelectionSync
        cartProduct={offerProduct}
        variantCount={0}
      >
        <OgabasseyPdpCriticalCommerceControls
          cartHref={'/cart' as Route}
          productName="Pixel 9 Pro"
        />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(cartMocks.addToCart).not.toHaveBeenCalled();

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          awaitingQuerySelectionSync
          cartProduct={offerProduct}
          variantCount={0}
        >
          <OgabasseyPdpCriticalQuerySync routeOfferMissing />
          <OgabasseyPdpCriticalCommerceControls
            cartHref={'/cart' as Route}
            productName="Pixel 9 Pro"
          />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    const missingOfferButton = screen.getByRole('button', {
      name: 'Add to cart',
    });
    expect(missingOfferButton).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(
      'This offer is no longer available.'
    );
    fireEvent.click(missingOfferButton);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('unlocks canonical purchases once canonicalReset commits', () => {
    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceProvider
        awaitingQuerySelectionSync
        cartProduct={offerProduct}
        variantCount={0}
      >
        <OgabasseyPdpCriticalCommerceControls
          cartHref={'/cart' as Route}
          productName="Pixel 9 Pro"
        />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          awaitingQuerySelectionSync
          cartProduct={offerProduct}
          variantCount={0}
        >
          <OgabasseyPdpCriticalQuerySync canonicalReset />
          <OgabasseyPdpCriticalCommerceControls
            cartHref={'/cart' as Route}
            productName="Pixel 9 Pro"
          />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    const addButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(addButton).not.toHaveAttribute('aria-disabled');
    fireEvent.click(addButton);
    expect(cartMocks.addToCart).toHaveBeenCalledTimes(1);
  });
});
