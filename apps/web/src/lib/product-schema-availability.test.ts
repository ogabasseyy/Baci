import { describe, expect, it } from 'vitest';
import { getProductSchemaAvailability } from './product-schema-availability';

describe('getProductSchemaAvailability', () => {
  it('resolves base product schema availability via the catalog SSoT', () => {
    expect(
      getProductSchemaAvailability({ manage_stock: false, stock_quantity: 0 })
    ).toBe('https://schema.org/InStock');
    expect(
      getProductSchemaAvailability({ manage_stock: true, stock_quantity: 0 })
    ).toBe('https://schema.org/OutOfStock');
  });
});
