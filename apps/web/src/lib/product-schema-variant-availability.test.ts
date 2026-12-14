import { describe, expect, it } from 'vitest';
import { getVariantSchemaAvailability } from './product-schema-variant-availability';

describe('getVariantSchemaAvailability', () => {
  it('resolves variant schema availability with zero fallback when scalar stock is omitted', () => {
    expect(
      getVariantSchemaAvailability(
        { manage_stock: true, stock_quantity: 5 },
        {}
      )
    ).toBe('https://schema.org/OutOfStock');
    expect(
      getVariantSchemaAvailability(
        { manage_stock: true, stock_quantity: 0 },
        { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 }
      )
    ).toBe('https://schema.org/InStock');
  });
});
