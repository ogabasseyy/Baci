import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantData, RoutingMode } from '@/hooks/merchant/types';
import type { Product } from '@/lib/products';
import { DefaultProductPageClientShell } from './default-product-page-client-shell';

const providerSpy =
  vi.fn<
    (props: {
      initialMerchant?: MerchantData;
      initialRoutingMode?: RoutingMode;
      slug?: string;
    }) => void
  >();

vi.mock('./default-product-detail-client', () => ({
  DefaultProductDetailClient: ({ product }: { product: Product }) => (
    <div data-testid="detail-client" data-product-id={product.id} />
  ),
}));

vi.mock('@/hooks/merchant/storefront-merchant-provider', () => ({
  StorefrontMerchantProvider: ({
    children,
    initialMerchant,
    initialRoutingMode,
    slug,
  }: {
    children: ReactNode;
    initialMerchant?: MerchantData;
    initialRoutingMode?: RoutingMode;
    slug?: string;
  }) => {
    providerSpy({ initialMerchant, initialRoutingMode, slug });
    return <div data-testid="merchant-provider">{children}</div>;
  },
}));

describe('DefaultProductPageClientShell', () => {
  const product = { id: 'prod-42', name: 'Tablet' } as Product;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders product detail and semantic sections without StorefrontMerchantProvider when merchant is omitted', () => {
    render(
      <DefaultProductPageClientShell
        product={product}
        semanticSections={<section data-testid="semantic">Details</section>}
      />
    );

    expect(screen.queryByTestId('merchant-provider')).toBeNull();
    expect(providerSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('detail-client')).toHaveAttribute(
      'data-product-id',
      'prod-42'
    );
    expect(screen.getByTestId('semantic')).toHaveTextContent('Details');
  });

  it('wraps content in StorefrontMerchantProvider with defaults and slug fallback', () => {
    const merchant = { id: 'm-1', business_name: 'Shop' } as MerchantData;

    render(
      <DefaultProductPageClientShell
        merchant={merchant}
        product={product}
        semanticSections={<section data-testid="semantic">Details</section>}
        storeSlug="fallback-slug"
      />
    );

    expect(screen.getByTestId('merchant-provider')).toBeInTheDocument();
    expect(providerSpy).toHaveBeenCalledWith({
      initialMerchant: merchant,
      initialRoutingMode: 'path',
      slug: 'fallback-slug',
    });
  });

  it('prefers merchant.slug and explicit routingMode when provided', () => {
    const merchant = {
      id: 'm-2',
      slug: 'merchant-slug',
      business_name: 'Shop 2',
    } as MerchantData;

    render(
      <DefaultProductPageClientShell
        merchant={merchant}
        product={product}
        routingMode="domain"
        semanticSections={<div>Specs</div>}
        storeSlug="ignored-fallback"
      />
    );

    expect(providerSpy).toHaveBeenCalledWith({
      initialMerchant: merchant,
      initialRoutingMode: 'domain',
      slug: 'merchant-slug',
    });
  });
});
