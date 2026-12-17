import { describe, expect, it } from 'vitest';
import { resolveCanonicalManualUpdateValue } from './canonical-manual-update-values';

const finiteProduct = {
  manageStock: true,
  inventoryTrackingPolicy: 'off',
  stock: 7,
  stockQuantity: 4,
};

describe('canonical manual update value regressions', () => {
  it.each([
    [900.5, 900.5],
    [null, 1200],
    [undefined, null],
  ])('uses the preselected variant price %s without reading legacy Jumia price fields', (priceOverride, expected) => {
    // These fields are extra properties, not an assertion about how a future
    // source adapter selects a variant or maps legacy Jumia records.
    const product = { price: 1200, jumia_price: 400, jumia_sale_price: 300 };
    const variant = { priceOverride, jumia_price: 200, jumia_sale_price: 100 };
    if (priceOverride === undefined) {
      Reflect.deleteProperty(variant, 'priceOverride');
    }

    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'price',
        product,
        variant,
      })
    ).toBe(expected);
  });

  it.each([
    'stock',
    'stockQuantity',
  ])('rejects omitted raw product %s', (key) => {
    // Simulate a source projection dropping a required field at runtime.
    const product = { ...finiteProduct };
    Reflect.deleteProperty(product, key);

    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'stock',
        product,
        variant: null,
      })
    ).toBeNull();
  });

  it('rejects an omitted raw variant quantity despite valid parent stock', () => {
    const variant = { inventoryTrackingPolicy: 'off', stockQuantity: 2 };
    Reflect.deleteProperty(variant, 'stockQuantity');

    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'stock',
        product: finiteProduct,
        variant,
      })
    ).toBeNull();
  });
});
