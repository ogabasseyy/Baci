import { describe, expect, it } from 'vitest';
import {
  applyGoogleFeedInventoryOverlay,
  findGoogleFeedProductsNeedingDeltaOverlay,
  type GoogleFeedInventoryOverlay,
} from './apply-google-feed-inventory-overlay';
import type { FeedProduct } from './feed-types';

describe('apply-google-feed-inventory-overlay', () => {
  it('preserves uninspected products on partial overlays while dropping positively deleted or non-active products', () => {
    const overlay: GoogleFeedInventoryOverlay = {
      products: {
        'prod-deleted': {
          status: 'deleted',
          hasVariants: null,
          inventoryTrackingPolicy: null,
        },
        'prod-draft': {
          status: 'draft',
          hasVariants: false,
          inventoryTrackingPolicy: 'off',
        },
      },
      variants: {},
    };
    const products: FeedProduct[] = [
      {
        id: 'prod-deleted',
        name: 'Deleted Phone',
        description: 'Phone',
        price: 400_000,
        stock: 5,
        stock_quantity: 5,
        manage_stock: true,
      },
      {
        id: 'prod-draft',
        name: 'Draft Phone',
        description: 'Phone',
        price: 400_000,
        stock: 5,
        stock_quantity: 5,
        manage_stock: true,
      },
      {
        id: 'prod-uninspected',
        name: 'Uninspected Active Phone',
        description: 'Phone',
        price: 400_000,
        stock: 5,
        stock_quantity: 5,
        manage_stock: true,
      },
    ];

    expect(
      applyGoogleFeedInventoryOverlay(products, overlay).map((p) => p.id)
    ).toEqual(['prod-uninspected']);
  });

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

  it('synthesizes unlimited effective_policy on missing variant overlay entries under serialized_then_unlimited and continue parents', () => {
    const overlay: GoogleFeedInventoryOverlay = {
      products: {
        'prod-stu': {
          status: 'active',
          hasVariants: true,
          inventoryTrackingPolicy: 'serialized_then_unlimited',
        },
        'prod-cont': {
          status: 'active',
          hasVariants: true,
          inventoryTrackingPolicy: 'continue',
        },
      },
      variants: {},
    };
    const [stu, cont] = applyGoogleFeedInventoryOverlay(
      [
        {
          id: 'prod-stu',
          name: 'Partner Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
          variants: [{ id: 'var-missing-stu', stock_quantity: 0 }],
        },
        {
          id: 'prod-cont',
          name: 'Continue Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
          variants: [{ id: 'var-missing-cont', stock_quantity: 0 }],
        },
      ],
      overlay
    );

    expect(stu?.variants?.[0]).toMatchObject({
      id: 'var-missing-stu',
      effective_policy: 'serialized_then_unlimited',
    });
    expect(cont?.variants?.[0]).toMatchObject({
      id: 'var-missing-cont',
      effective_policy: 'continue',
    });
  });
});
