import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { useCurrency } from '@/hooks/use-currency';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type { Product } from '@/lib/products';

function MockDefaultDetail({ product }: { product: Product }) {
  const { currencyCode, formatCurrency } = useCurrency();
  const basePath = useMerchantSafe()?.basePath ?? '';
  return (
    <article aria-label="Default product detail">
      {product.name}
      <span data-testid="currency-code">{currencyCode}</span>
      <span data-testid="formatted-price">{formatCurrency(product.price)}</span>
      <span data-testid="base-path">{basePath}</span>
    </article>
  );
}

const mockDefaultProductDetailClient = vi.hoisted(() =>
  vi.fn((_props: { product: Product }) => null)
);

vi.mock('./default-product-detail-client', () => ({
  DefaultProductDetailClient: (props: { product: Product }) => {
    mockDefaultProductDetailClient(props);
    return <MockDefaultDetail product={props.product} />;
  },
}));

import { DefaultProductPageRenderer } from './default-product-page-renderer';

function makeProduct(): Product {
  return {
    brand: 'HP',
    category: 'Laptops',
    category_slug: 'laptops',
    condition: 'new',
    description: 'A laptop',
    fulfillmentFields: [],
    gtin: '',
    id: 'product-1',
    image: '/hp.jpg',
    imageHint: 'hp laptop',
    imageLarge: '/hp.jpg',
    manage_stock: true,
    merchant_id: 'merchant-1',
    mpn: '',
    name: 'HP Laptop 14',
    price: 645_600,
    slug: 'hp-laptop-14',
    status: 'active',
    stock: 5,
  };
}

describe('DefaultProductPageRenderer', () => {
  it('renders the generic product client with semantic sections', async () => {
    const semanticSections: ReactNode = (
      <section aria-label="Semantic product sections">
        Crawlable details
      </section>
    );

    render(
      <DefaultProductPageRenderer
        product={makeProduct()}
        semanticSections={semanticSections}
      />
    );

    expect(
      await screen.findByRole('article', { name: 'Default product detail' })
    ).toHaveTextContent('HP Laptop 14');
    expect(mockDefaultProductDetailClient).toHaveBeenCalledWith(
      expect.objectContaining({
        product: expect.objectContaining({ name: 'HP Laptop 14' }),
      })
    );
    expect(
      screen.getByRole('region', { name: 'Semantic product sections' })
    ).toHaveTextContent('Crawlable details');
  });

  it('preserves non-NGN merchant currency and basePath when outer shell merchant snapshot is null during SSR', async () => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <DefaultProductPageRenderer
          merchant={{
            id: 'merchant-us',
            user_id: '',
            business_name: 'US Tech Store',
            business_type: 'electronics',
            slug: 'us-tech',
            country: 'US',
            payout_currency: 'USD',
          }}
          product={makeProduct()}
          routingMode="path"
          semanticSections={null}
          storeSlug="us-tech"
        />
      </StorefrontMerchantProvider>
    );

    expect(await screen.findByTestId('currency-code')).toHaveTextContent('USD');
    expect(screen.getByTestId('formatted-price')).toHaveTextContent(
      '$645,600.00'
    );
    expect(screen.getByTestId('base-path')).toHaveTextContent('/us-tech');
  });
});
