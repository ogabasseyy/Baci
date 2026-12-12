import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import {
  OgabasseyPdpCriticalCommerceControls,
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalCommerceSummary,
} from './critical-commerce-entry.client';

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({ addToCart: vi.fn(), cart: [], setIsCartOpen: vi.fn() }),
}));

it('exports component functions so the app router never resolves a lazy reference to another lazy object', () => {
  expect(typeof OgabasseyPdpCriticalCommerceProvider).toBe('function');
  expect(typeof OgabasseyPdpCriticalCommerceSummary).toBe('function');
  expect(typeof OgabasseyPdpCriticalCommerceControls).toBe('function');
});

it('hydrates price and purchase controls together under the same commerce provider', async () => {
  render(
    <Suspense fallback="Loading purchase controls">
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={{
          id: 'iphone',
          name: 'iPhone 14',
          slug: 'iphone-14',
          price: 300000,
          description: '',
          image: '/iphone.png',
          imageLarge: '/iphone.png',
          imageHint: 'phone',
          brand: 'Apple',
          gtin: '',
          mpn: '',
          stock: 2,
          status: 'active',
          manage_stock: true,
        }}
        variantCount={0}
      >
        <OgabasseyPdpCriticalCommerceSummary />
        <OgabasseyPdpCriticalCommerceControls
          cartHref="/cart"
          productName="iPhone 14"
        />
      </OgabasseyPdpCriticalCommerceProvider>
    </Suspense>
  );
  expect(screen.getByText('Loading purchase controls')).toBeInTheDocument();
  expect(
    await screen.findByRole('button', { name: /add to cart/i })
  ).toBeEnabled();
  expect(screen.getByText(/300,000/)).toBeInTheDocument();
});
