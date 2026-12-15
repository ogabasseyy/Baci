import { describe, expect, it } from 'vitest';
import type { CachedMerchant, CachedProductLcpHint } from '@/lib/cached-data';
import { getProductPriceRange } from '@/lib/get-product-price-range';
import { generateProductSchema } from '@/lib/seo-utils';
import {
  buildCriticalCommerceRouteProduct,
  mapCachedProductLcpHintToRouteProduct,
} from './category-product-lcp-projection';
import { buildCategoryProductMetadata } from './category-product-metadata';

describe('mapCachedProductLcpHintToRouteProduct effective_policy & archived parity', () => {
  it('preserves anchor-resolved effective_policy: off on unmanaged serialized_strict simple products so categorized PDP metadata keeps live pricing', () => {
    const lcpHint = {
      id: 'prod-anchor-off',
      merchant_id: 'merchant-1',
      name: 'iPhone 15',
      slug: 'iphone-15',
      status: 'active',
      price: 920_000,
      manage_stock: false,
      stock: 0,
      stock_quantity: 0,
      has_variants: false,
      inventory_tracking_policy: 'serialized_strict',
      effective_policy: 'off',
      available_units: 0,
    } as unknown as CachedProductLcpHint & {
      status: string;
      effective_policy: string;
      available_units: number;
    };

    const routeProduct = buildCriticalCommerceRouteProduct(
      mapCachedProductLcpHintToRouteProduct(lcpHint)
    );

    expect(routeProduct.effective_policy).toBe('off');
    expect(getProductPriceRange(routeProduct)).toEqual({
      min: 920_000,
      max: 920_000,
      hasRange: false,
    });
  });

  it('projects parent_product_id so archived consolidated children stay non-indexable on category PDP metadata and strips saved schema_markup.offers on archived LCP products', () => {
    const merchant = {
      id: 'merchant-1',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      is_published: true,
      payout_currency: 'NGN',
      country: 'NG',
    } as CachedMerchant;

    const archivedChildRouteProduct = mapCachedProductLcpHintToRouteProduct({
      id: 'child-1',
      merchant_id: 'merchant-1',
      parent_product_id: 'parent-iphone-16',
      name: 'Archived Consolidated Child',
      slug: 'archived-consolidated-child',
      status: 'archived',
      price: 800_000,
      manage_stock: false,
      stock: 5,
      stock_quantity: 5,
    } as unknown as CachedProductLcpHint & {
      parent_product_id: string;
      status: string;
    });

    const childMetadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant,
      product: archivedChildRouteProduct,
      storeSlug: 'ogabassey',
    });
    expect(childMetadata.robots).toMatchObject({ index: false, follow: true });

    const standaloneArchivedLcpProduct = mapCachedProductLcpHintToRouteProduct({
      id: 'standalone-1',
      merchant_id: 'merchant-1',
      parent_product_id: null,
      has_publication_history: true,
      name: 'Tecno Spark Slim',
      slug: 'tecno-spark-slim',
      status: 'archived',
      price: 215_000,
      manage_stock: false,
      stock: 8,
      stock_quantity: 8,
      schema_markup: {
        brand: { name: 'Tecno' },
        offers: {
          '@type': 'Offer',
          availability: 'https://schema.org/InStock',
          price: 215_000,
        },
      },
    } as unknown as CachedProductLcpHint & {
      has_publication_history: boolean;
      parent_product_id: null;
      status: string;
    });

    const everPublishedMetadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant,
      product: standaloneArchivedLcpProduct,
      storeSlug: 'ogabassey',
    });
    expect(everPublishedMetadata.robots).toMatchObject({
      index: true,
      follow: true,
    });

    const neverPublishedMetadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant,
      product: {
        ...standaloneArchivedLcpProduct,
        has_publication_history: false,
      },
      storeSlug: 'ogabassey',
    });
    expect(neverPublishedMetadata.robots).toMatchObject({
      index: false,
      follow: true,
    });

    const standaloneArchivedRouteProduct = buildCriticalCommerceRouteProduct(
      standaloneArchivedLcpProduct
    );

    expect(standaloneArchivedRouteProduct.schema_markup).toEqual({
      brand: { name: 'Tecno' },
    });
    const generatedSchema = generateProductSchema(
      standaloneArchivedRouteProduct,
      'Ogabassey',
      'NGN',
      'NG'
    );
    expect(generatedSchema.offers).toMatchObject({
      availability: 'https://schema.org/OutOfStock',
    });
  });
});
