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

  it('requests delta refresh for both missing products and cached products with newly added variants', () => {
    const overlay: GoogleFeedInventoryOverlay = {
      products: {
        'prod-cached': {
          status: 'active',
          hasVariants: true,
          inventoryTrackingPolicy: 'serialized_strict',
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
        variants: [
          { id: 'var-1', stock_quantity: 0 },
          { id: 'var-2-new', stock_quantity: 0 },
        ],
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
    ).toEqual(['prod-cached', 'prod-new']);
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
