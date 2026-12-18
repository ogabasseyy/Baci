import { describe, expect, it } from 'vitest';
import {
  getDeliveryEstimateToolInputSchema,
  getProductVariantsToolInputSchema,
  lookupManufacturerSpecsToolInputSchema,
  searchCatalogToolInputSchema,
} from './ekaette-chatwoot-tools';

describe('ekaette-chatwoot-tools schemas', () => {
  it('validates catalog search inputs and rejects invalid bounds', () => {
    expect(
      searchCatalogToolInputSchema.parse({
        query: ' iPhone 15 ',
        category: 'smartphones',
        minPrice: 0,
        maxPrice: 900000,
      })
    ).toEqual({
      query: 'iPhone 15',
      category: 'smartphones',
      minPrice: 0,
      maxPrice: 900000,
    });
    expect(
      searchCatalogToolInputSchema.safeParse({ query: 'ok', maxPrice: 0 })
        .success
    ).toBe(false);
  });

  it('validates variant slug, delivery estimate, and manufacturer spec inputs', () => {
    expect(
      getProductVariantsToolInputSchema.parse({ slug: ' iphone-13 ' })
    ).toEqual({ slug: 'iphone-13' });
    expect(
      getProductVariantsToolInputSchema.safeParse({ slug: '   ' }).success
    ).toBe(false);

    expect(
      getDeliveryEstimateToolInputSchema.parse({ state: 'Lagos', subtotal: 0 })
    ).toEqual({ state: 'Lagos', subtotal: 0 });
    expect(
      getDeliveryEstimateToolInputSchema.safeParse({ state: 'L' }).success
    ).toBe(false);

    expect(
      lookupManufacturerSpecsToolInputSchema.parse({
        productSlugs: ['iphone-13', 'galaxy-s24'],
        topic: 'MagSafe support',
      })
    ).toEqual({
      productSlugs: ['iphone-13', 'galaxy-s24'],
      topic: 'MagSafe support',
    });
    expect(
      lookupManufacturerSpecsToolInputSchema.safeParse({
        productSlugs: ['a', 'b', 'c', 'd'],
        topic: 'MagSafe support',
      }).success
    ).toBe(false);
  });
});
