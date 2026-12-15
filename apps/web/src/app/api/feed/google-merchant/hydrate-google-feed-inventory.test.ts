import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleFeedInventoryOverlay } from './apply-google-feed-inventory-overlay';

const mockBuildOverlay =
  vi.fn<
    (
      supabase: unknown,
      merchantId: string,
      targetProductIds?: readonly string[]
    ) => Promise<GoogleFeedInventoryOverlay>
  >();

const { mockCacheLife, mockCacheTag } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: (...args: unknown[]) => mockCacheTag(...args),
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: vi.fn(() => ({ client: 'anon' })),
}));

vi.mock('./build-google-feed-inventory-overlay', () => ({
  buildGoogleFeedInventoryOverlay: (
    supabase: unknown,
    merchantId: string,
    targetProductIds?: readonly string[]
  ) => mockBuildOverlay(supabase, merchantId, targetProductIds),
}));

import { hydrateGoogleMerchantFeedProducts } from './hydrate-google-feed-inventory';

describe('hydrateGoogleMerchantFeedProducts', () => {
  beforeEach(() => {
    mockBuildOverlay.mockReset();
  });

  it('merges delta overlay entries when cached products changed updated_at or added variants', async () => {
    mockBuildOverlay
      .mockResolvedValueOnce({
        products: {
          'prod-1': {
            status: 'active',
            hasVariants: false,
            inventoryTrackingPolicy: 'serialized_strict',
            updatedAt: '2026-12-14T09:00:00Z',
            effectivePolicy: 'serialized_strict',
            availableUnits: 0,
          },
        },
        variants: {},
      })
      .mockResolvedValueOnce({
        products: {
          'prod-1': {
            status: 'active',
            hasVariants: false,
            inventoryTrackingPolicy: 'serialized_then_unlimited',
            updatedAt: '2026-12-14T09:10:00Z',
            effectivePolicy: 'serialized_then_unlimited',
            availableUnits: 0,
          },
        },
        variants: {},
      });

    const hydrated = await hydrateGoogleMerchantFeedProducts('merchant-1', [
      {
        id: 'prod-1',
        name: 'Partner Phone',
        description: 'Phone',
        price: 500_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
        updated_at: '2026-12-14T09:10:00Z',
      },
    ]);

    expect(mockBuildOverlay).toHaveBeenCalledTimes(2);
    expect(mockCacheLife).toHaveBeenCalledTimes(2);
    expect(mockCacheTag).toHaveBeenCalledTimes(2);
    expect(mockBuildOverlay).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'merchant-1',
      ['prod-1']
    );
    expect(hydrated[0]).toMatchObject({
      id: 'prod-1',
      effective_policy: 'serialized_then_unlimited',
    });
  });

  it('drops newly archived products that are absent from a complete active-only overlay', async () => {
    const { applyGoogleFeedInventoryOverlay } = await import(
      './apply-google-feed-inventory-overlay'
    );
    const activeProduct = {
      id: 'prod-active',
      name: 'Active Phone',
      description: 'Phone',
      price: 500_000,
      stock: 3,
      stock_quantity: 3,
      manage_stock: true,
    };
    const newlyArchivedProduct = {
      id: 'prod-archived',
      name: 'Archived Phone',
      description: 'Discontinued',
      price: 450_000,
      stock: 2,
      stock_quantity: 2,
      manage_stock: true,
    };

    const filtered = applyGoogleFeedInventoryOverlay(
      [activeProduct, newlyArchivedProduct],
      {
        completeActiveSet: true,
        products: {
          'prod-active': {
            status: 'active',
            hasVariants: false,
            inventoryTrackingPolicy: 'off',
          },
        },
        variants: {},
      }
    );

    expect(filtered.map((item) => item.id)).toEqual(['prod-active']);
  });
});
