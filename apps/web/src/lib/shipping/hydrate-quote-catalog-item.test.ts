import { describe, expect, it } from 'vitest';
import {
  type CatalogProductRow,
  hydrateQuoteItemFromCatalog,
  normalizeCatalogMatchText,
  resolveUnambiguousCatalogProduct,
} from './hydrate-quote-catalog-item';

const baseProduct: CatalogProductRow = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  name: 'iPhone 15 Pro',
  weight_value: 2,
  weight_unit: 'lb',
  dimensions: { length: 16, width: 8, height: 4, unit: 'cm' },
  commodity_code: ' 851712 ',
};

describe('hydrateQuoteItemFromCatalog', () => {
  it('hydrates physical fields from catalog while keeping client value', () => {
    const hydrated = hydrateQuoteItemFromCatalog(
      {
        product_id: baseProduct.id,
        name: 'Stale Name',
        quantity: 2,
        weight: 1,
        value: 0,
        length: 99,
      },
      baseProduct
    );

    expect(hydrated).toMatchObject({
      product_id: baseProduct.id,
      name: 'iPhone 15 Pro',
      quantity: 2,
      value: 0,
      length: 16,
      width: 8,
      height: 4,
      hsCode: '851712',
    });
    expect(hydrated.weight).toBeCloseTo(0.90718474, 6);
  });

  it('normalizes whitespace/case and rejects physically conflicting candidates', () => {
    expect(normalizeCatalogMatchText('  Galaxy   Tab ')).toBe('galaxy tab');
    expect(
      resolveUnambiguousCatalogProduct([
        baseProduct,
        {
          ...baseProduct,
          id: '550e8400-e29b-41d4-a716-446655440001',
          weight_value: 3,
        },
      ])
    ).toBeNull();
  });
});
