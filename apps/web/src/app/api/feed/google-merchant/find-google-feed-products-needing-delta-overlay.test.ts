import { describe, expect, it } from 'vitest';
import type { GoogleFeedInventoryOverlay } from './apply-google-feed-inventory-overlay';
import type { FeedProduct } from './feed-types';
import { findGoogleFeedProductsNeedingDeltaOverlay } from './find-google-feed-products-needing-delta-overlay';

describe('findGoogleFeedProductsNeedingDeltaOverlay', () => {
  it('requests delta refresh for missing products, newly added variants, or known products whose updated_at or status changed', () => {
    const overlay: GoogleFeedInventoryOverlay = {
      products: {
        'prod-cached': {
          status: 'active',
          hasVariants: true,
          inventoryTrackingPolicy: 'serialized_strict',
          updatedAt: '2026-12-14T09:00:00Z',
        },
        'prod-updated': {
          status: 'active',
          hasVariants: false,
          inventoryTrackingPolicy: 'serialized_then_unlimited',
          updatedAt: '2026-12-14T09:00:00Z',
        },
        'prod-unchanged': {
          status: 'active',
          hasVariants: false,
          inventoryTrackingPolicy: 'off',
          updatedAt: '2026-12-14T09:00:00Z',
        },
      },
      variants: {
        'prod-cached:var-1': {
          effectivePolicy: 'serialized_strict',
          availableUnits: 3,
        },
      },
    };
    const products: FeedProduct[] = [
      {
        id: 'prod-cached',
        name: 'Cached Phone',
        description: 'Phone',
        price: 800_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
        updated_at: '2026-12-14T09:00:00Z',
        variants: [
          { id: 'var-1', stock_quantity: 0 },
          { id: 'var-2-new', stock_quantity: 0 },
        ],
      },
      {
        id: 'prod-updated',
        name: 'Recently Archived or Policy-Updated Phone',
        description: 'Phone',
        price: 700_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
        updated_at: '2026-12-14T09:05:00Z',
      },
      {
        id: 'prod-unchanged',
        name: 'Unchanged Phone',
        description: 'Phone',
        price: 600_000,
        stock: 5,
        stock_quantity: 5,
        manage_stock: true,
        updated_at: '2026-12-14T09:00:00Z',
      },
      {
        id: 'prod-new',
        name: 'Brand New Phone',
        description: 'Phone',
        price: 900_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
      },
    ];

    expect(
      findGoogleFeedProductsNeedingDeltaOverlay(products, overlay)
    ).toEqual(['prod-cached', 'prod-updated', 'prod-new']);
  });
});
