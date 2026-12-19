import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import { CategoryProductQuerySynchronizer } from './category-product-query-synchronizer';

vi.mock('next/navigation', () => ({
  permanentRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    preloadOgabasseyPdpProductResources: vi.fn(),
  })
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client',
  () => ({
    OgabasseyPdpCriticalQuerySync: () => null,
  })
);

const sampleProduct: Product = {
  id: 'prod-1',
  name: 'Pixel 9 Pro',
  slug: 'pixel-9-pro',
  description: 'Flagship phone',
  status: 'active',
  price: 900000,
  manage_stock: true,
  stock: 10,
  image: 'https://cdn.example.com/base.jpg',
  imageLarge: 'https://cdn.example.com/base.jpg',
  imageHint: '',
  brand: 'Google',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
  variants: [
    {
      id: 'var-base',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      condition: 'new',
      price_override: 900000,
      stock_quantity: 5,
      primary_image: 'https://cdn.example.com/base.jpg',
      attributes: { storage: '128GB', color: 'Obsidian' },
    },
    {
      id: 'var-512',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      condition: 'used',
      price_override: 1100000,
      stock_quantity: 3,
      primary_image: 'https://cdn.example.com/pixel-512.jpg',
      attributes: { storage: '512GB', color: 'Hazel' },
    },
  ],
};

const canonicalSelection = {
  attributes: { storage: '128GB', color: 'Obsidian' },
  variantId: 'var-base',
};

describe('CategoryProductQuerySynchronizer selection noindex coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.head.innerHTML = '';
  });

  it.each([
    [{}, true],
    [{ __baci_metadata_cache_bucket: 'metadata-blocking' }, true],
    [{ __baci_metadata_cache_bucket: 'streaming' }, true],
    [{ __baci_metadata_cache_bucket: 'streaming', storage: '128GB' }, false],
    [{ storage: '128GB' }, false],
    [{ condition: 'new' }, false],
    [{ color: ['Hazel', 'Black'] }, false],
    [{ offer_id: 'missing' }, false],
    [{ variantId: 'gone' }, false],
    [{ utm_campaign: 'sample' }, false],
  ] as const)('only approves feed parameters describing the resolved SKU %o', async (overrides, eligible) => {
    const query = {
      variantId: 'var-512',
      condition: 'used',
      color: 'Hazel',
      storage: '512GB',
      ...overrides,
    };
    render(
      await CategoryProductQuerySynchronizer({
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct: sampleProduct,
        searchParams: Promise.resolve({
          ...query,
          color:
            typeof query.color === 'string' ? query.color : [...query.color],
        }),
        slug: 'ogabassey.com',
      })
    );
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
    expect(
      document
        .querySelector('[data-baci-variant]')
        ?.getAttribute('data-baci-variant')
    ).toBe(eligible ? 'var-512' : undefined);
  });

  it('approves a refurbished feed link after the storefront normalizes the SKU to open_box', async () => {
    render(
      await CategoryProductQuerySynchronizer({
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct: {
          ...sampleProduct,
          variants: sampleProduct.variants?.map((sku) =>
            sku.id === 'var-512' ? { ...sku, condition: 'open_box' } : sku
          ),
        },
        searchParams: Promise.resolve({
          __baci_metadata_cache_bucket: 'metadata-blocking',
          variantId: 'var-512',
          condition: 'refurbished',
          color: 'Hazel',
          storage: '512GB',
        }),
        slug: 'ogabassey.com',
      })
    );
    expect(document.querySelector('[data-baci-variant]')).toHaveAttribute(
      'data-baci-variant',
      'var-512'
    );
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
  });

  it('emits noindex, follow for condition-only and condition+attribute selection params on static OgaBassey tenants', async () => {
    const conditionOnlyElement = await CategoryProductQuerySynchronizer({
      basePreloadImage: sampleProduct.image,
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ condition: 'used' }),
      slug: 'ogabassey.com',
    });

    const { unmount } = render(conditionOnlyElement);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
    unmount();

    const conditionAndAttributeElement = await CategoryProductQuerySynchronizer(
      {
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct: sampleProduct,
        searchParams: Promise.resolve({
          condition: 'used',
          storage: '512GB',
          color: 'Hazel',
        }),
        slug: 'ogabassey',
      }
    );

    const { unmount: unmountCombined } = render(conditionAndAttributeElement);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
    unmountCombined();
  });

  it('does not emit noindex for campaign tracking params without selection axes', async () => {
    const trackingElement = await CategoryProductQuerySynchronizer({
      basePreloadImage: sampleProduct.image,
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ utm_source: 'google', gclid: '123' }),
      slug: 'ogabassey.com',
    });

    render(trackingElement);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });
});
