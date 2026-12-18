import { describe, expect, it } from 'vitest';
import { resolveCanonicalManualUpdateValue } from './canonical-manual-update-values';

const finiteProduct = {
  manageStock: true,
  inventoryTrackingPolicy: 'off',
  stock: 7,
  stockQuantity: 0,
};

describe('canonical Jumia manual update values', () => {
  it('uses canonical product price without requiring stock evidence', () => {
    const product = { price: 1200.5, jumia_price: 1, stockQuantity: -1 };

    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'price',
        product,
        variant: null,
      })
    ).toBe(1200.5);
  });

  it.each([
    [900, 900],
    [19.99, 19.99],
    [99_999_999.99, 99_999_999.99],
    [null, 1200],
    [0, null],
    [-1, null],
    [1.001, null],
    [19.990000000000002, null],
    [Number.MIN_VALUE, null],
    [100_000_000, null],
    [Number.POSITIVE_INFINITY, null],
    [Number.NaN, null],
    ['900', null],
    [undefined, null],
  ])('validates variant price %s without masking invalid overrides', (priceOverride, expected) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'price',
        product: { price: 1200 },
        variant: { priceOverride },
      })
    ).toBe(expected);
  });

  it.each([
    null,
    0,
    -1,
    1.001,
    19.990000000000002,
    Number.MIN_VALUE,
    100_000_000,
    Number.POSITIVE_INFINITY,
    Number.NaN,
    '1200',
  ])('blocks invalid canonical product price %s', (price) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'price',
        product: { price },
        variant: null,
      })
    ).toBeNull();
  });

  it.each([
    0.01, 19.99, 99_999_999.99,
  ])('preserves a canonical product price of %s through null variant fallback', (price) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'price',
        product: { price },
        variant: { priceOverride: null },
      })
    ).toBe(price);
  });

  it.each([
    [7, 0, 7],
    [7, null, 7],
    [7, 2, 2],
    [null, 0, 0],
    [null, null, null],
    [2_147_483_647, 0, 2_147_483_647],
    [0, 2_147_483_647, 2_147_483_647],
    [2_147_483_648, 3, null],
    [0, 2_147_483_648, null],
    [-1, 0, null],
    [0, 1.5, null],
    [0, Number.MAX_SAFE_INTEGER + 1, null],
    ['7', 0, null],
    [Number.POSITIVE_INFINITY, 0, null],
  ])('validates raw product stock (%s, %s) before effective stock', (stock, stockQuantity, expected) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'stock',
        product: { ...finiteProduct, stock, stockQuantity },
        variant: null,
      })
    ).toBe(expected);
  });

  it.each([
    [false, 'off'],
    [null, 'off'],
    [true, 'serialized_strict'],
    [true, 'serialized_then_unlimited'],
    [true, null],
  ])('blocks unproven product stock tracking (%s, %s)', (manageStock, inventoryTrackingPolicy) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'stock',
        product: { ...finiteProduct, manageStock, inventoryTrackingPolicy },
        variant: { inventoryTrackingPolicy: 'off', stockQuantity: 4 },
      })
    ).toBeNull();
  });

  it.each([
    ['inherit', 4, 4],
    ['off', 0, 0],
    ['off', 2_147_483_647, 2_147_483_647],
    ['off', 2_147_483_648, null],
    ['serialized_strict', 4, null],
    ['serialized_then_unlimited', 4, null],
    [null, 4, null],
    ['off', null, null],
    ['off', Number.NaN, null],
    ['off', -1, null],
    ['off', 1.5, null],
    ['off', Number.MAX_SAFE_INTEGER + 1, null],
    ['off', '4', null],
  ])('validates variant stock (%s, %s) without falling back to product stock', (inventoryTrackingPolicy, stockQuantity, expected) => {
    expect(
      resolveCanonicalManualUpdateValue({
        operation: 'stock',
        product: finiteProduct,
        variant: { inventoryTrackingPolicy, stockQuantity },
      })
    ).toBe(expected);
  });
});
