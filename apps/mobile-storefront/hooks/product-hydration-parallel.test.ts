import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { hydrateProductRows } from './product-hydration';

const mockHydrateProductRowsWithStorefrontVariants: jest.Mock = jest.fn();
const mockHydrateProductRowsWithBaseInventory: jest.Mock = jest.fn();
const mockHydrateProductRowsWithConditionOffers: jest.Mock = jest.fn();

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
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

describe('hydrateProductRows parallel orchestration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('runs variant, base-inventory, and condition-offer hydrations in parallel and merges fields by id', async () => {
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
