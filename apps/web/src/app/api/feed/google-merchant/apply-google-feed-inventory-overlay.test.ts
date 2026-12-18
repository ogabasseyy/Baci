import { describe, expect, it } from 'vitest';
import {
  applyGoogleFeedInventoryOverlay,
  type GoogleFeedInventoryOverlay,
} from './apply-google-feed-inventory-overlay';
import { FEED_CONSTANTS } from './feed-constants';
import { getFeedStockCount } from './feed-stock';
import type { FeedProduct } from './feed-types';

describe('applyGoogleFeedInventoryOverlay', () => {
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

  it('preserves variant-level unlimited policies and existing scalar stock when variant overlay entry is missing under a serialized_strict parent', () => {
    const overlay: GoogleFeedInventoryOverlay = {
      products: {
        'prod-strict': {
          status: 'active',
          hasVariants: true,
          inventoryTrackingPolicy: 'serialized_strict',
        },
      },
      variants: {},
    };
    const [hydrated] = applyGoogleFeedInventoryOverlay(
      [
        {
          id: 'prod-strict',
          name: 'Strict Parent With Partner Variant',
          description: 'Phone',
          price: 900_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
          variants: [
            {
              id: 'var-partner-stu',
              stock_quantity: 0,
              inventory_tracking_policy: 'serialized_then_unlimited',
            },
            {
              id: 'var-off-stocked',
              stock_quantity: 4,
              inventory_tracking_policy: 'off',
            },
            {
              id: 'var-known-strict',
              stock_quantity: 5,
              effective_policy: 'serialized_strict',
            },
          ],
        },
      ],
      overlay
    );

    if (!hydrated) throw new Error('Expected hydrated product');
    expect(getFeedStockCount(hydrated, hydrated.variants?.[0])).toBe(
      FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY
    );
    expect(getFeedStockCount(hydrated, hydrated.variants?.[1])).toBe(4);
    expect(getFeedStockCount(hydrated, hydrated.variants?.[2])).toBe(0);
  });
});
