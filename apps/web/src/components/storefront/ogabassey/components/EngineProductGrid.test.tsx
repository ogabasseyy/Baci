import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';

vi.mock('@baci/shared/storefront', () => ({
  prioritizeSmartphoneProducts: vi.fn((products: unknown[]) => products),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('./AdvancedProductFilters', () => ({
  AdvancedProductFilters: (props: {
    onSelectCondition: (condition: string) => void;
  }) => (
    <div>
      <button onClick={() => props.onSelectCondition('New')}>Filter New</button>
      <button onClick={() => props.onSelectCondition('Used')}>Filter Used</button>
    </div>
  ),
}));

vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<unknown>) => {
    const source = loader.toString();

    if (source.includes('AdvancedProductFilters')) {
      return (props: {
        onSelectCondition: (condition: string) => void;
      }) => (
        <div>
          <button onClick={() => props.onSelectCondition('New')}>
            Filter New
          </button>
          <button onClick={() => props.onSelectCondition('Used')}>
            Filter Used
          </button>
        </div>
      );
    }

    if (source.includes('ProductListItem')) {
      return () => <div data-testid="list-item" />;
    }

    if (source.includes('FloatingParticles')) {
      return () => null;
    }

    return () => null;
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/test-store'),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: vi.fn(() => ({
    cart: [],
    items: [],
    addToCart: vi.fn(),
    totalItems: 0,
  })),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(() => ({ merchant: { id: 'm-1', slug: 'test' } })),
}));

vi.mock('../data/products', () => ({ products: [] }));

vi.mock('../providers/v2-saved-context', () => ({
  useV2Saved: vi.fn(() => ({
    savedIds: new Set(),
    toggleSaved: vi.fn(),
    isSaved: vi.fn(() => false),
  })),
}));

vi.mock('./AdUnit', () => ({
  AdUnit: () => <div data-testid="ad-unit" />,
}));

vi.mock('./ProductGridItem', () => ({
  ProductGridItem: ({
    product,
  }: {
    product: {
      name: string;
      condition?: string;
      has_variants?: boolean;
      image_alt?: string;
      image_payloads?: readonly unknown[];
      variant_model?: string;
    };
  }) => (
    <article
      data-condition={product.condition ?? ''}
      data-has-variants={String(product.has_variants ?? false)}
      data-image-alt={product.image_alt ?? ''}
      data-image-payload-count={String(product.image_payloads?.length ?? 0)}
      data-variant-model={product.variant_model ?? ''}
    >
      {product.name}
    </article>
  ),
}));

import { prioritizeSmartphoneProducts } from '@baci/shared/storefront';
import { useSearchParams } from 'next/navigation';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { EngineProductGrid } from './EngineProductGrid';

afterEach(() => {
  vi.resetAllMocks();
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams() as ReturnType<typeof useSearchParams>
  );
  vi.mocked(useMerchantSafe).mockReturnValue({
    merchant: { id: 'm-1', slug: 'test' },
    basePath: '/test-store',
  } as ReturnType<typeof useMerchantSafe>);
});

function createTestProduct(overrides: Partial<Product>): Product {
  return {
    id: 'product-1',
    name: 'Test Product',
    description: '',
    status: 'active',
    price: 1000,
    manage_stock: true,
    stock: 1,
    image: '',
    imageLarge: '',
    imageHint: '',
    brand: '',
    gtin: '',
    mpn: '',
    images: [],
    ...overrides,
  };
}

describe('EngineProductGrid', () => {
  it('renders without crashing with empty products', () => {
    const { container } = render(
      <EngineProductGrid externalProducts={[]} categories={[]} />
    );
    expect(container).toBeDefined();
  });

  it('passes products through prioritizeSmartphoneProducts', () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'tv-1',
            name: 'Samsung TV',
            price: 2000000,
            category: 'Smart TVs',
            stock: 2,
            brand: 'Samsung',
          }),
          createTestProduct({
            id: 'phone-1',
            name: 'iPhone 16',
            price: 1800000,
            category: 'Smartphones',
            stock: 4,
            brand: 'Apple',
          }),
        ]}
        categories={[]}
      />
    );

    expect(vi.mocked(prioritizeSmartphoneProducts)).toHaveBeenCalled();
    expect(screen.getAllByRole('article').map((item) => item.textContent)).toEqual(
      ['Samsung TV', 'iPhone 16']
    );
  });

  it('does not invent a New badge when a product has no condition data', () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'accessory-1',
            name: 'Phone Grip',
            price: 8000,
            stock: 5,
            condition: undefined,
            available_conditions: undefined,
            has_condition_offers: false,
          }),
        ]}
        categories={[]}
      />
    );

    expect(screen.getByRole('article')).toHaveAttribute('data-condition', '');
  });

  it('preserves SKU-matrix metadata from storefront products for quick-add guards', () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'iphone-15-family',
            name: 'iPhone 15 Family',
            price: 900000,
            stock: 3,
            available_conditions: ['open_box', 'used'],
            has_variants: true,
            variant_model: 'sku_matrix',
          }),
        ]}
        categories={[]}
      />
    );

    expect(screen.getByRole('article')).toHaveAttribute(
      'data-has-variants',
      'true'
    );
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-variant-model',
      'sku_matrix'
    );
  });

  it('passes mapped primary image alt text into rendered product cards', () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'phone-1',
            image: '/front.jpg',
            images: [
              { url: '/front.jpg', alt: 'Front view', order: 0 },
              { url: '/back.jpg', alt: 'Back view', order: 1 },
            ],
            name: 'iPhone 16',
            stock: 4,
          }),
        ]}
        categories={[]}
      />
    );

    expect(screen.getByRole('article')).toHaveAttribute(
      'data-image-alt',
      'Front view'
    );
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-image-payload-count',
      '2'
    );
  });

  it('initializes category from ?category= URL param when valid', () => {
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('category=Smartphones') as ReturnType<
        typeof useSearchParams
      >
    );

    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'tv-1',
            name: 'Samsung TV',
            category: 'Smart TVs',
            stock: 2,
          }),
          createTestProduct({
            id: 'phone-1',
            name: 'iPhone 16',
            category: 'Smartphones',
            stock: 4,
          }),
        ]}
        categories={[
          { name: 'Smartphones', slug: 'smartphones' },
          { name: 'Smart TVs', slug: 'smart-tvs' },
        ]}
      />
    );

    const articles = screen.getAllByRole('article');
    expect(articles).toHaveLength(1);
    expect(articles[0]?.textContent).toBe('iPhone 16');
  });

  it('ignores unknown ?category= URL param and shows all products', () => {
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('category=Unknown') as ReturnType<
        typeof useSearchParams
      >
    );

    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'tv-1',
            name: 'Samsung TV',
            category: 'Smart TVs',
            stock: 2,
          }),
          createTestProduct({
            id: 'phone-1',
            name: 'iPhone 16',
            category: 'Smartphones',
            stock: 4,
          }),
        ]}
        categories={[
          { name: 'Smartphones', slug: 'smartphones' },
          { name: 'Smart TVs', slug: 'smart-tvs' },
        ]}
      />
    );

    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('links the view-all CTA to the products index route', () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'phone-1',
            name: 'iPhone 16',
            category: 'Smartphones',
            stock: 4,
          }),
        ]}
        categories={[{ name: 'Smartphones', slug: 'smartphones' }]}
      />
    );

    expect(
      screen.getByRole('link', { name: 'View all products' })
    ).toHaveAttribute('href', '/test-store/products');
    expect(
      screen.getByRole('link', { name: 'View all products' })
    ).toHaveAttribute('data-prefetch', 'false');
    expect(
      screen.getByRole('link', { name: 'View all products' }).className
    ).toContain('text-white/70');
    expect(
      screen.getByRole('link', { name: 'View all products' }).className
    ).toContain('hover:text-white');
  });

  it('uses /products when basePath is empty', () => {
    vi.mocked(useMerchantSafe).mockReturnValue({
      merchant: { id: 'm-1', slug: 'test' },
      basePath: '',
    } as ReturnType<typeof useMerchantSafe>);

    render(
      <EngineProductGrid
        externalProducts={[createTestProduct({ id: 'phone-1', stock: 4 })]}
        categories={[]}
      />
    );

    expect(
      screen.getByRole('link', { name: 'View all products' })
    ).toHaveAttribute('href', '/products');
  });

  it('falls back to storeSlug when MerchantProvider is absent', () => {
    vi.mocked(useMerchantSafe).mockReturnValue(null);

    render(
      <EngineProductGrid
        storeSlug="test-store"
        externalProducts={[createTestProduct({ id: 'phone-1', stock: 4 })]}
        categories={[]}
      />
    );

    expect(
      screen.getByRole('link', { name: 'View all products' })
    ).toHaveAttribute('href', '/test-store/products');
  });

  it('uses /products when basePath is root', () => {
    vi.mocked(useMerchantSafe).mockReturnValue({
      merchant: { id: 'm-1', slug: 'test' },
      basePath: '/',
    } as ReturnType<typeof useMerchantSafe>);

    render(
      <EngineProductGrid
        externalProducts={[createTestProduct({ id: 'phone-1', stock: 4 })]}
        categories={[]}
      />
    );

    expect(
      screen.getByRole('link', { name: 'View all products' })
    ).toHaveAttribute('href', '/products');
  });

  it('respects a reduced initialDisplayCount for home merchandising', () => {
    render(
      <EngineProductGrid
        externalProducts={Array.from({ length: 13 }, (_, index) =>
          createTestProduct({
            id: `product-${index + 1}`,
            name: `Product ${index + 1}`,
            stock: index + 1,
          })
        )}
        categories={[]}
        initialDisplayCount={12}
      />
    );

    expect(screen.getAllByRole('article')).toHaveLength(12);
    expect(screen.queryByText('Product 13')).not.toBeInTheDocument();
  });

  it('supports later inline ad breakpoints for the homepage feed', () => {
    render(
      <EngineProductGrid
        externalProducts={Array.from({ length: 12 }, (_, index) =>
          createTestProduct({
            id: `product-${index + 1}`,
            name: `Product ${index + 1}`,
            stock: index + 1,
          })
        )}
        categories={[]}
        initialDisplayCount={12}
        inlineAdBreakpoints={[12, 24]}
      />
    );

    expect(screen.getAllByTestId('ad-unit')).toHaveLength(1);
  });

  it('matches condition filters against available_conditions for mixed-condition families', async () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'family-1',
            name: 'Galaxy S24 Family',
            category: 'Smartphones',
            stock: 4,
            condition: 'new',
            available_conditions: ['new', 'used'],
          }),
          createTestProduct({
            id: 'family-2',
            name: 'iPhone 16 New',
            category: 'Smartphones',
            stock: 3,
            condition: 'new',
            available_conditions: ['new'],
          }),
        ]}
        categories={[{ name: 'Smartphones', slug: 'smartphones' }]}
      />
    );

    expect(screen.getAllByRole('article')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Filter Used' }));

    await waitFor(() => {
      const articles = screen.getAllByRole('article');
      expect(articles).toHaveLength(1);
      expect(articles[0]?.textContent).toBe('Galaxy S24 Family');
    });
  });

  it('keeps legacy condition-offer families visible when filtering by new or used', async () => {
    render(
      <EngineProductGrid
        externalProducts={[
          createTestProduct({
            id: 'family-1',
            name: 'PlayStation 5 Family',
            category: 'Consoles',
            stock: 2,
            condition: 'new',
            has_condition_offers: true,
            available_conditions: [],
          }),
          createTestProduct({
            id: 'family-2',
            name: 'Nintendo Switch',
            category: 'Consoles',
            stock: 2,
            condition: 'new',
            available_conditions: ['new'],
          }),
        ]}
        categories={[{ name: 'Consoles', slug: 'consoles' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Filter Used' }));

    await waitFor(() => {
      expect(screen.getAllByRole('article').map((item) => item.textContent)).toEqual([
        'PlayStation 5 Family',
      ]);
    });
  });

  it('shows warm filter-empty copy and supports merchant overrides', async () => {
    render(
      <EngineProductGrid
        emptyBody="Clear a filter or ask us to source what you need."
        emptyHeading="Nothing matched those filters right now."
        externalProducts={[
          createTestProduct({
            id: 'phone-new',
            name: 'iPhone 16 New',
            category: 'Smartphones',
            stock: 3,
            condition: 'new',
            available_conditions: ['new'],
          }),
        ]}
        categories={[{ name: 'Smartphones', slug: 'smartphones' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Filter Used' }));

    await waitFor(() => {
      expect(
        screen.getByText('Nothing matched those filters right now.')
      ).toBeInTheDocument();
      expect(
        screen.getByText('Clear a filter or ask us to source what you need.')
      ).toBeInTheDocument();
    });
  });
});
