import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  hydrateProductRows,
  hydrateRowsNeedingBaseInventory,
  hydrateRowsNeedingConditionOffers,
  hydrateRowsNeedingStorefrontVariants,
  needsBaseInventoryHydration,
  needsConditionOffersHydration,
  needsVariantHydration,
} from './product-hydration';

const mockHydrateProductRowsWithStorefrontVariants: jest.Mock = jest.fn();
const mockHydrateProductRowsWithBaseInventory: jest.Mock = jest.fn();
const mockHydrateProductRowsWithConditionOffers: jest.Mock = jest.fn();
const mockLoggerWarn = jest.fn();

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
    error: jest.fn(),
  }),
}));

jest.mock('@/lib/storefront-product-variants', () => ({
  hydrateProductRowsWithStorefrontVariants: (...args: unknown[]) =>
    mockHydrateProductRowsWithStorefrontVariants(...args),
}));

jest.mock('@/lib/storefront-product-base-inventory', () => ({
  hydrateProductRowsWithBaseInventory: (...args: unknown[]) =>
    mockHydrateProductRowsWithBaseInventory(...args),
}));

jest.mock('@/lib/storefront-product-offers', () => ({
  hydrateProductRowsWithConditionOffers: (...args: unknown[]) =>
    mockHydrateProductRowsWithConditionOffers(...args),
}));

describe('product-hydration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('identifies every variant-bearing product as a hydration candidate', () => {
    expect(
      needsVariantHydration({
        has_variants: true,
        variants: undefined,
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: true,
        variants: null,
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: true,
        variants: [],
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: true,
        variants: 'not-an-array',
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: true,
        variants: [{ id: 'variant-1' }],
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: false,
        variants: [],
      })
    ).toBe(false);
    expect(
      needsVariantHydration({
        variants: [],
      })
    ).toBe(false);
    expect(
      needsVariantHydration({
        has_variants: false,
        variant_model: 'sku_matrix',
        variants: [],
      })
    ).toBe(true);
    expect(
      needsVariantHydration({
        has_variants: null,
        variant_model: 'sku_matrix',
        variants: [],
      })
    ).toBe(true);
  });

  it('returns empty hydration input without calling the variant hydrator', async () => {
    await expect(hydrateRowsNeedingStorefrontVariants([])).resolves.toEqual([]);

    expect(mockHydrateProductRowsWithStorefrontVariants).not.toHaveBeenCalled();
  });

  it('hydrates all variant-bearing rows in one batch and preserves row order', async () => {
    const rows = [
      {
        id: 'needs-hydration',
        has_variants: true,
        variants: [],
      },
      {
        id: 'already-hydrated',
        has_variants: true,
        variants: [{ id: 'embedded-variant' }],
      },
      {
        id: 'simple-product',
        has_variants: false,
        variants: [],
      },
    ];
    const hydratedRow = {
      ...rows[0],
      variants: [{ id: 'hydrated-variant' }],
    };
    const rehydratedEmbeddedRow = {
      ...rows[1],
      variants: [{ id: 'rpc-variant' }],
    };
    mockHydrateProductRowsWithStorefrontVariants.mockImplementationOnce(
      async () => [rehydratedEmbeddedRow, hydratedRow]
    );

    const result = await hydrateRowsNeedingStorefrontVariants(rows);

    expect(mockHydrateProductRowsWithStorefrontVariants).toHaveBeenCalledWith([
      rows[0],
      rows[1],
    ]);
    expect(mockHydrateProductRowsWithStorefrontVariants).toHaveBeenCalledTimes(
      1
    );
    expect(result).toEqual([hydratedRow, rehydratedEmbeddedRow, rows[2]]);
    expect(result[2]).toBe(rows[2]);
  });

  it('leaves rows with non-string ids unchanged during hydration', async () => {
    const rows = [
      {
        id: 123,
        has_variants: true,
        variants: [],
      },
    ];
    mockHydrateProductRowsWithStorefrontVariants.mockImplementationOnce(
      async () => rows
    );

    const result = await hydrateRowsNeedingStorefrontVariants(rows);

    // The non-string-id row still routes through the hydrator (it matches
    // `needsVariantHydration`), but the post-hydration lookup map filters by
    // `typeof row.id === 'string'`, so the original row falls through and
    // identity is preserved.
    expect(mockHydrateProductRowsWithStorefrontVariants).toHaveBeenCalledWith([
      rows[0],
    ]);
    expect(result).toEqual(rows);
    expect(result[0]).toBe(rows[0]);
  });

  it('marks attempted rows when variant hydration throws', async () => {
    const rows = [
      {
        id: 'needs-hydration',
        has_variants: true,
        variants: [],
      },
      {
        id: 'not-attempted',
        has_variants: false,
      },
    ];
    mockHydrateProductRowsWithStorefrontVariants.mockImplementationOnce(() =>
      Promise.reject(new Error('RPC failed'))
    );

    const result = await hydrateRowsNeedingStorefrontVariants(rows);

    // Thrown failures carry the same marker as RPC error results so
    // exact variant links surface retry; unattempted rows stay clean.
    expect(result).toEqual([
      { ...rows[0], variants_hydration_failed: true },
      rows[1],
    ]);
    expect(result[1]).toBe(rows[1]);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Failed to hydrate storefront variants; using original rows',
      expect.objectContaining({
        error: expect.any(Error),
      })
    );
  });

  it('identifies only non-variant rows as base inventory candidates', () => {
    expect(
      needsBaseInventoryHydration({ has_variants: false, variants: [] })
    ).toBe(true);
    expect(needsBaseInventoryHydration({ variants: [] })).toBe(true);
    expect(
      needsBaseInventoryHydration({ has_variants: true, variants: [] })
    ).toBe(false);
  });

  it('hydrates only simple rows with base inventory in one batch', async () => {
    const rows = [
      {
        id: 'simple-product',
        has_variants: false,
        variants: [],
      },
      {
        id: 'variant-product',
        has_variants: true,
        variants: [],
      },
    ];
    const hydratedRow = {
      ...rows[0],
      base_effective_policy: 'serialized_strict',
      base_available_units: 4,
    };
    mockHydrateProductRowsWithBaseInventory.mockImplementationOnce(async () => [
      hydratedRow,
    ]);

    const result = await hydrateRowsNeedingBaseInventory(rows);

    expect(mockHydrateProductRowsWithBaseInventory).toHaveBeenCalledWith([
      rows[0],
    ]);
    expect(mockHydrateProductRowsWithBaseInventory).toHaveBeenCalledTimes(1);
    expect(result).toEqual([hydratedRow, rows[1]]);
    expect(result[1]).toBe(rows[1]);
  });

  it('marks attempted rows when base inventory hydration throws', async () => {
    const rows = [
      {
        id: 'simple-product',
        has_variants: false,
        variants: [],
      },
      {
        id: 'variant-product',
        has_variants: true,
        variants: [],
      },
    ];
    mockHydrateProductRowsWithBaseInventory.mockImplementationOnce(() =>
      Promise.reject(new Error('RPC failed'))
    );

    const result = await hydrateRowsNeedingBaseInventory(rows);

    // Thrown failures carry the same marker as RPC error results so the
    // PDP surfaces retry instead of the stock fallback; unattempted rows
    // stay clean.
    expect(result).toEqual([
      { ...rows[0], base_inventory_hydration_failed: true },
      rows[1],
    ]);
    expect(result[1]).toBe(rows[1]);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Failed to hydrate base inventory; using original rows',
      expect.objectContaining({
        error: expect.any(Error),
      })
    );
  });

  it('identifies only flagged rows as condition-offer candidates', () => {
    expect(needsConditionOffersHydration({ has_condition_offers: true })).toBe(
      true
    );
    expect(needsConditionOffersHydration({ has_condition_offers: false })).toBe(
      false
    );
    expect(needsConditionOffersHydration({})).toBe(false);
  });

  it('returns empty hydration input without calling the offer hydrator', async () => {
    await expect(hydrateRowsNeedingConditionOffers([])).resolves.toEqual([]);

    expect(mockHydrateProductRowsWithConditionOffers).not.toHaveBeenCalled();
  });

  it('hydrates only flagged rows with condition offers in one batch', async () => {
    const rows = [
      {
        id: 'offer-product',
        has_condition_offers: true,
        offers: [],
      },
      {
        id: 'plain-product',
        has_condition_offers: false,
        offers: [],
      },
    ];
    const hydratedRow = {
      ...rows[0],
      offers: [{ id: 'offer-7' }],
    };
    mockHydrateProductRowsWithConditionOffers.mockImplementationOnce(
      async () => [hydratedRow]
    );

    const result = await hydrateRowsNeedingConditionOffers(rows);

    expect(mockHydrateProductRowsWithConditionOffers).toHaveBeenCalledWith([
      rows[0],
    ]);
    expect(mockHydrateProductRowsWithConditionOffers).toHaveBeenCalledTimes(1);
    expect(result).toEqual([hydratedRow, rows[1]]);
    expect(result[1]).toBe(rows[1]);
  });

  it('marks attempted rows when offer hydration throws', async () => {
    const rows = [
      {
        id: 'offer-product',
        has_condition_offers: true,
        offers: [],
      },
      {
        id: 'not-attempted',
        has_condition_offers: false,
      },
    ];
    mockHydrateProductRowsWithConditionOffers.mockImplementationOnce(() =>
      Promise.reject(new Error('RPC failed'))
    );

    const result = await hydrateRowsNeedingConditionOffers(rows);

    // Thrown failures carry the same marker as RPC error results so
    // exact offer links surface retry; unattempted rows stay clean.
    expect(result).toEqual([
      { ...rows[0], offers_hydration_failed: true },
      rows[1],
    ]);
    expect(result[1]).toBe(rows[1]);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Failed to hydrate condition offers; using original rows',
      expect.objectContaining({
        error: expect.any(Error),
      })
    );
  });

  it('runs variant, base-inventory, and condition-offer hydrations in parallel and merges fields', async () => {
    const rows = [
      {
        id: 'variant-and-offer',
        has_variants: true,
        has_condition_offers: true,
        variants: [],
        offers: [],
      },
      {
        id: 'simple-product',
        has_variants: false,
        has_condition_offers: false,
      },
    ];

    let resolveVariants!: (value: unknown) => void;
    let resolveInventory!: (value: unknown) => void;
    let resolveOffers!: (value: unknown) => void;

    mockHydrateProductRowsWithStorefrontVariants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveVariants = resolve;
        })
    );
    mockHydrateProductRowsWithBaseInventory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInventory = resolve;
        })
    );
    mockHydrateProductRowsWithConditionOffers.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOffers = resolve;
        })
    );

    const pending = hydrateProductRows(rows, { includeConditionOffers: true });

    // All three RPC hydrators must have started before any of them resolves.
    expect(mockHydrateProductRowsWithStorefrontVariants).toHaveBeenCalledTimes(
      1
    );
    expect(mockHydrateProductRowsWithBaseInventory).toHaveBeenCalledTimes(1);
    expect(mockHydrateProductRowsWithConditionOffers).toHaveBeenCalledTimes(1);

    resolveVariants([{ ...rows[0], variants: [{ id: 'v-1' }] }]);
    resolveInventory([{ ...rows[1], base_available_units: 9 }]);
    resolveOffers([{ ...rows[0], offers: [{ id: 'offer-1' }] }]);

    const result = await pending;

    expect(result).toEqual([
      {
        ...rows[0],
        variants: [{ id: 'v-1' }],
        offers: [{ id: 'offer-1' }],
      },
      {
        ...rows[1],
        base_available_units: 9,
      },
    ]);
  });

  it('preserves failure markers when one parallel hydrator throws and another succeeds', async () => {
    const rows = [
      {
        id: 'variant-and-offer',
        has_variants: true,
        has_condition_offers: true,
        variants: [],
        offers: [],
      },
    ];

    mockHydrateProductRowsWithStorefrontVariants.mockImplementationOnce(() =>
      Promise.reject(new Error('variant timeout'))
    );
    mockHydrateProductRowsWithConditionOffers.mockImplementationOnce(
      async () => [{ ...rows[0], offers: [{ id: 'offer-9' }] }]
    );

    const result = await hydrateProductRows(rows, {
      includeConditionOffers: true,
    });

    expect(result).toEqual([
      {
        ...rows[0],
        variants_hydration_failed: true,
        offers: [{ id: 'offer-9' }],
      },
    ]);
  });
});
