import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import { CategoryProductQuerySynchronizer } from './category-product-query-synchronizer';

const mockPermanentRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockPreloadOgabasseyPdpProductResources = vi.fn();
const mockCriticalQuerySync = vi.fn<(props: unknown) => void>();

vi.mock('next/navigation', () => ({
  permanentRedirect: (url: string) => mockPermanentRedirect(url),
}));

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    preloadOgabasseyPdpProductResources: (args: unknown) =>
      mockPreloadOgabasseyPdpProductResources(args),
  })
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client',
  () => ({
    OgabasseyPdpCriticalQuerySync: (props: unknown) => {
      mockCriticalQuerySync(props);
      return null;
    },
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
      condition: 'new',
      price_override: 1100000,
      stock_quantity: 3,
      primary_image: 'https://cdn.example.com/pixel-512.jpg',
      attributes: { storage: '512GB', color: 'Hazel' },
    },
  ],
  offers: [
    {
      id: 'offer-used-1',
      condition: 'used',
      price: 750000,
      stock_quantity: 2,
    },
  ],
};

const canonicalSelection = {
  attributes: { storage: '128GB', color: 'Obsidian' },
  variantId: 'var-base',
};

describe('CategoryProductQuerySynchronizer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves a single variantId without normalizing unrelated SKUs', async () => {
    const [other, selected] = sampleProduct.variants ?? [];
    if (!other || !selected) throw new Error('test variants missing');
    const commerceProduct = {
      ...sampleProduct,
      variants: [
        {
          ...other,
          get attributes(): never {
            throw new Error('unrelated SKU');
          },
        },
        selected,
      ],
    };
    render(
      await CategoryProductQuerySynchronizer({
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct,
        searchParams: Promise.resolve({
          variantId: 'var-512',
          __baci_metadata_cache_bucket: 'metadata-blocking',
        }),
        slug: 'ogabassey.com',
      })
    );
    expect(mockCriticalQuerySync).toHaveBeenCalledWith(
      expect.objectContaining({
        initialVariantSelection: expect.objectContaining({
          variantId: 'var-512',
          attributes: selected.attributes,
        }),
      })
    );
  });

  it.each([
    { variantId: 'gone' },
    { variantId: 'var-512', condition: 'new' },
    { variantId: ['var-512', 'var-base'] },
  ])('withholds cache approval for invalid or mixed requests %o', async (query) => {
    render(
      await CategoryProductQuerySynchronizer({
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct: sampleProduct,
        searchParams: Promise.resolve(query),
        slug: 'ogabassey.com',
      })
    );
    expect(document.querySelector('[data-baci-variant]')).toBeNull();
  });

  it('does not rescan the catalog for a query-free product URL', async () => {
    const commerceProduct = {
      ...sampleProduct,
      get variants(): Product['variants'] {
        throw new Error('duplicate variant read');
      },
    };
    render(
      await CategoryProductQuerySynchronizer({
        basePreloadImage: sampleProduct.image,
        canonicalSelection,
        commerceProduct,
        searchParams: Promise.resolve({}),
        slug: 'ogabassey.com',
      })
    );
    expect(mockCriticalQuerySync).toHaveBeenCalledWith({
      canonicalReset: true,
      initialVariantSelection: canonicalSelection,
    });
  });

  it('emits canonicalReset when no explicit variant or offer query is present', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({}),
      slug: 'ogabassey.com',
    });

    render(element);

    expect(mockCriticalQuerySync).toHaveBeenCalledWith({
      canonicalReset: true,
      initialVariantSelection: canonicalSelection,
    });
    expect(mockPreloadOgabasseyPdpProductResources).not.toHaveBeenCalled();
  });

  it('preloads distinct variant image and syncs explicit variant_id deep links', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ variant_id: 'var-512' }),
      slug: 'ogabassey.com',
    });

    render(element);

    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      productId: 'prod-1',
      src: 'https://cdn.example.com/pixel-512.jpg',
      omitCdnPreconnect: true,
    });
    expect(mockCriticalQuerySync).toHaveBeenCalledWith({
      initialOfferId: null,
      initialVariantSelection: {
        attributes: { storage: '512GB', color: 'Hazel' },
        condition: 'new',
        variantId: 'var-512',
      },
      routeOfferMissing: false,
    });
  });

  it('seeds offer condition for explicit offer_id queries and avoids duplicate preloads', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ offer_id: 'offer-used-1' }),
      slug: 'ogabassey',
    });

    render(element);

    expect(mockPreloadOgabasseyPdpProductResources).not.toHaveBeenCalled();
    expect(mockCriticalQuerySync).toHaveBeenCalledWith({
      initialOfferId: 'offer-used-1',
      initialVariantSelection: {
        ...canonicalSelection,
        condition: 'used',
      },
      routeOfferMissing: false,
    });
  });

  it('marks routeOfferMissing and emits noindex robots meta when an explicit offer_id is absent on a static OgaBassey tenant', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ offer_id: 'offer-gone' }),
      slug: 'ogabassey',
    });

    render(element);

    expect(mockCriticalQuerySync).toHaveBeenCalledWith({
      initialOfferId: null,
      initialVariantSelection: canonicalSelection,
      routeOfferMissing: true,
    });
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
  });

  it('emits noindex robots meta for a stale variant_id on a static OgaBassey tenant', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ variant_id: 'var-gone' }),
      slug: 'ogabassey.com',
    });

    render(element);
    expect(document.querySelector('[data-baci-variant]')).toBeNull();

    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
  });

  it('emits noindex robots meta for valid explicit variant/offer query params on static OgaBassey tenants to prevent duplicate UUID indexing', async () => {
    const validVariantElement = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ variantId: 'var-512' }),
      slug: 'ogabassey.com',
    });

    const { unmount } = render(validVariantElement);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'data-baci-variant',
      'var-512'
    );
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, follow'
    );
    unmount();

    const cleanCanonicalElement = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({}),
      slug: 'ogabassey.com',
    });

    const { unmount: unmountClean } = render(cleanCanonicalElement);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    unmountClean();

    const nonStaticElement = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ variant_id: 'var-gone' }),
      slug: 'teststore',
    });

    render(nonStaticElement);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('redirects invalid attribute-only variant parameters before syncing query state', async () => {
    await expect(
      CategoryProductQuerySynchronizer({
        basePreloadImage: 'https://cdn.example.com/base.jpg',
        canonicalSelection,
        commerceProduct: sampleProduct,
        searchParams: Promise.resolve({ storage: '512GB' }),
        slug: 'ogabassey',
      })
    ).rejects.toThrow('NEXT_REDIRECT:/ogabassey/smartphones/pixel-9-pro');

    expect(mockCriticalQuerySync).not.toHaveBeenCalled();
  });

  it('retains runtime preconnect for non-ogabassey.com hosts when preloading variant images', async () => {
    const element = await CategoryProductQuerySynchronizer({
      basePreloadImage: 'https://cdn.example.com/base.jpg',
      canonicalSelection,
      commerceProduct: sampleProduct,
      searchParams: Promise.resolve({ variant_id: 'var-512' }),
      slug: 'teststore.usebaci.com',
    });

    render(element);

    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      productId: 'prod-1',
      src: 'https://cdn.example.com/pixel-512.jpg',
    });
  });
});
