import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from '@baci/shared/lib/product-inventory';
import { describe, expect, it } from 'vitest';
import { resolveVariantInventory } from './resolve-variant-inventory';

describe('resolveVariantInventory', () => {
  it.each([
    0, 4,
  ])('inherits stock %s for a standard variant with null quantity', (stock) => {
    expect(
      resolveVariantInventory(
        { manage_stock: false, stock },
        { effective_policy: 'standard', stock_quantity: null }
      )
    ).toEqual({
      manageStock: true,
      stock,
      stockQuantity: stock,
      purchasable: stock > 0,
    });
  });
  it('keeps unmanaged inventory unbounded with a JSON-safe finite cap despite a zero snapshot', () => {
    const resolved = resolveVariantInventory(
      { manage_stock: false, stock: 0 },
      { effective_policy: 'off', stock_quantity: 0 }
    );
    expect(resolved).toEqual({
      manageStock: false,
      stock: 0,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      purchasable: true,
    });
    expect(JSON.parse(JSON.stringify(resolved)).stockQuantity).toBe(
      UNBOUNDED_CATALOG_STOCK_QUANTITY
    );
  });
  it('uses exact strict units ahead of stale scalar stock', () => {
    expect(
      resolveVariantInventory(
        { manage_stock: false, stock: 9 },
        {
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 9,
        }
      )
    ).toMatchObject({ manageStock: true, stock: 0, purchasable: false });
  });
  it('keeps then-unlimited inventory unbounded with a JSON-safe finite cap', () => {
    const resolved = resolveVariantInventory(
      { manage_stock: false, stock: 0 },
      { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 }
    );
    expect(resolved).toMatchObject({
      stock: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      purchasable: true,
    });
    expect(JSON.parse(JSON.stringify(resolved)).stock).toBe(
      UNBOUNDED_CATALOG_STOCK_QUANTITY
    );
  });
  it('fails closed when parent manages stock and neither parent nor variant carries a quantity', () => {
    expect(resolveVariantInventory({ manage_stock: true }, {})).toEqual({
      manageStock: true,
      stock: 0,
      stockQuantity: 0,
      purchasable: false,
    });
  });
});
