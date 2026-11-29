import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCriticalCartProduct } from './critical-cart-product';
import { formatCriticalPrice } from './critical-commerce-selection';
import {
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalQuerySync,
  useOgabasseyPdpCriticalCommerce,
} from './critical-commerce.client';

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: vi.fn(),
    cart: [],
    sharedCartEnabled: false,
    updateQuantity: vi.fn(),
  }),
}));

const multiVariantProduct = createCriticalCartProduct({
  id: 'prod-1',
  brand: 'Samsung',
  description: 'Galaxy S24 Ultra',
  gtin: '',
  name: 'Galaxy S24 Ultra',
  slug: 'galaxy-s24-ultra',
  price: 900_000,
  status: 'active',
  manage_stock: true,
  mpn: 'galaxy-s24-ultra',
  stock: 10,
  stock_quantity: 10,
  has_variants: true,
  image: 'https://cdn.ogabassey.com/core-assets/products/s24-default.avif',
  imageHint: 'Galaxy S24 Ultra',
  imageLarge: 'https://cdn.ogabassey.com/core-assets/products/s24-default.avif',
  variants: [
    {
      id: 'var-new-256',
      product_id: 'prod-1',
      merchant_id: 'merchant-1',
      attributes: { storage: '256GB' },
      condition: 'new',
      price_override: 750_000,
      stock_quantity: 4,
    },
    {
      id: 'var-used-512',
      product_id: 'prod-1',
      merchant_id: 'merchant-1',
      attributes: { storage: '512GB' },
      condition: 'used',
      price_override: 900_000,
      stock_quantity: 3,
    },
  ],
});

function Probe() {
  const commerce = useOgabasseyPdpCriticalCommerce();
  return (
    <div>
      <span data-testid="selected-storage">
        {commerce.selectedAttributes.storage ?? ''}
      </span>
      <span data-testid="selected-condition">
        {commerce.selectedAttributes.condition ?? ''}
      </span>
      <span data-testid="price">
        {formatCriticalPrice(commerce.productForCart.price, commerce.currency)}
      </span>
      <span data-testid="missing-offer">
        {String(commerce.routeOfferMissingActive)}
      </span>
      <button
        onClick={() => commerce.handleAttributeSelection('storage', '256GB')}
        type="button"
      >
        Pick 256GB
      </button>
    </div>
  );
}

describe('OgabasseyPdpCriticalQuerySync navigation overrides', () => {
  it('applies a genuinely new query navigation after shopper interaction on a previous offer URL', () => {
    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={multiVariantProduct}
        variantAxes={['storage']}
        variantAxisOptions={{ storage: ['256GB', '512GB'] }}
        variantCount={2}
      >
        <OgabasseyPdpCriticalQuerySync
          initialOfferId="offer-used"
          initialVariantSelection={{
            attributes: { storage: '512GB' },
            condition: 'used',
            variantId: 'var-used-512',
          }}
          routeOfferMissing={false}
        />
        <Probe />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('512GB');
    expect(screen.getByTestId('price')).toHaveTextContent('900,000');

    fireEvent.click(screen.getByRole('button', { name: 'Pick 256GB' }));
    expect(screen.getByTestId('selected-storage')).toHaveTextContent('256GB');
    expect(screen.getByTestId('price')).toHaveTextContent('750,000');

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          cartProduct={multiVariantProduct}
          variantAxes={['storage']}
          variantAxisOptions={{ storage: ['256GB', '512GB'] }}
          variantCount={2}
        >
          <OgabasseyPdpCriticalQuerySync
            initialOfferId="offer-next"
            initialVariantSelection={{
              attributes: { storage: '512GB' },
              condition: 'used',
              variantId: 'var-used-512',
            }}
            routeOfferMissing={false}
          />
          <Probe />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('512GB');
    expect(screen.getByTestId('selected-condition')).toHaveTextContent('used');
    expect(screen.getByTestId('price')).toHaveTextContent('900,000');

    fireEvent.click(screen.getByRole('button', { name: 'Pick 256GB' }));
    expect(screen.getByTestId('selected-storage')).toHaveTextContent('256GB');
    expect(screen.getByTestId('missing-offer')).toHaveTextContent('false');

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          cartProduct={multiVariantProduct}
          variantAxes={['storage']}
          variantAxisOptions={{ storage: ['256GB', '512GB'] }}
          variantCount={2}
        >
          <OgabasseyPdpCriticalQuerySync routeOfferMissing />
          <Probe />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    expect(screen.getByTestId('missing-offer')).toHaveTextContent('true');
  });

  it('applies a new offer query after shopper interaction following an initial canonical sync', () => {
    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={multiVariantProduct}
        variantAxes={['storage']}
        variantAxisOptions={{ storage: ['256GB', '512GB'] }}
        variantCount={2}
      >
        <OgabasseyPdpCriticalQuerySync
          canonicalReset
          initialVariantSelection={{
            attributes: { storage: '256GB' },
            condition: 'new',
            variantId: 'var-new-256',
          }}
        />
        <Probe />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('256GB');

    fireEvent.click(screen.getByRole('button', { name: 'Pick 256GB' }));

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          cartProduct={multiVariantProduct}
          variantAxes={['storage']}
          variantAxisOptions={{ storage: ['256GB', '512GB'] }}
          variantCount={2}
        >
          <OgabasseyPdpCriticalQuerySync
            initialOfferId="offer-used"
            initialVariantSelection={{
              attributes: { storage: '512GB' },
              condition: 'used',
              variantId: 'var-used-512',
            }}
            routeOfferMissing={false}
          />
          <Probe />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('512GB');
    expect(screen.getByTestId('selected-condition')).toHaveTextContent('used');
    expect(screen.getByTestId('price')).toHaveTextContent('900,000');

    fireEvent.click(screen.getByRole('button', { name: 'Pick 256GB' }));
    expect(screen.getByTestId('selected-storage')).toHaveTextContent('256GB');

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          cartProduct={multiVariantProduct}
          variantAxes={['storage']}
          variantAxisOptions={{ storage: ['256GB', '512GB'] }}
          variantCount={2}
        >
          <OgabasseyPdpCriticalQuerySync
            canonicalReset
            initialVariantSelection={{
              attributes: { storage: '256GB' },
              condition: 'new',
              variantId: 'var-new-256',
            }}
          />
          <Probe />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('256GB');
    expect(screen.getByTestId('price')).toHaveTextContent('750,000');

    fireEvent.click(screen.getByRole('button', { name: 'Pick 256GB' }));

    act(() => {
      rerender(
        <OgabasseyPdpCriticalCommerceProvider
          cartProduct={multiVariantProduct}
          variantAxes={['storage']}
          variantAxisOptions={{ storage: ['256GB', '512GB'] }}
          variantCount={2}
        >
          <OgabasseyPdpCriticalQuerySync
            initialOfferId="offer-used"
            initialVariantSelection={{
              attributes: { storage: '512GB' },
              condition: 'used',
              variantId: 'var-used-512',
            }}
            routeOfferMissing={false}
          />
          <Probe />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    });

    expect(screen.getByTestId('selected-storage')).toHaveTextContent('512GB');
    expect(screen.getByTestId('price')).toHaveTextContent('900,000');
  });
});
