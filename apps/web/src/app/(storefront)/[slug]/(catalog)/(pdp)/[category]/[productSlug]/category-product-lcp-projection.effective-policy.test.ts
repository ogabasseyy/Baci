import { describe, expect, it } from 'vitest';
import type { CachedProductLcpHint } from '@/lib/cached-data';
import { getProductPriceRange } from '@/lib/get-product-price-range';
import {
  buildCriticalCommerceRouteProduct,
  mapCachedProductLcpHintToRouteProduct,
} from './category-product-lcp-projection';

describe('mapCachedProductLcpHintToRouteProduct effective_policy preservation', () => {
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
});
