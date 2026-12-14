import { describe, expect, it } from 'vitest';
import { resolveCatalogVariantAvailability } from './resolve-catalog-variant-availability';

describe('resolveCatalogVariantAvailability', () => {
  it('enforces serialized_strict available_units even under an unmanaged parent', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 5 },
        {
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 5,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      publicQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 0 },
        {
          effective_policy: 'serialized_strict',
          available_units: 2,
          stock_quantity: 0,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      publicQuantity: 2,
    });
  });

  it('keeps serialized_then_unlimited variants purchasable at zero units', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 0 },
        {
          effective_policy: 'serialized_then_unlimited',
          available_units: 0,
          stock_quantity: 0,
        }
      )
    ).toMatchObject({
      mode: 'tracked_unlimited',
      isPurchasable: true,
      sellWhenOutOfStock: true,
      publicQuantity: null,
    });
  });

  it('respects missingVariantStockPolicy when variant scalar quantity is absent', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 4 },
        {},
        { missingVariantStockPolicy: 'inherit_parent' }
      )
    ).toMatchObject({
      isPurchasable: true,
      publicQuantity: 4,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 4 },
        {},
        { missingVariantStockPolicy: 'zero' }
      )
    ).toMatchObject({
      isPurchasable: false,
      publicQuantity: 0,
    });
  });

  it('preserves variant onHandQuantity under an unmanaged parent when variant and parent quantities differ', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 10 },
        { stock_quantity: 3 }
      )
    ).toMatchObject({
      mode: 'unmanaged',
      isPurchasable: true,
      onHandQuantity: 3,
      publicQuantity: null,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 10 },
        {},
        { missingVariantStockPolicy: 'inherit_parent' }
      )
    ).toMatchObject({
      mode: 'unmanaged',
      isPurchasable: true,
      onHandQuantity: 10,
      publicQuantity: null,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 10 },
        {},
        { missingVariantStockPolicy: 'zero' }
      )
    ).toMatchObject({
      mode: 'unmanaged',
      isPurchasable: true,
      onHandQuantity: 0,
      publicQuantity: null,
    });
  });

  it('lets explicit zero units win over stale is_purchasable=true without fabricating quantity 1 or contradictory in_stock/0 state', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 0 },
        {
          is_purchasable: true,
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 5,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      availability: 'out_of_stock',
      onHandQuantity: 0,
      publicQuantity: 0,
      stock: 0,
      stockQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true },
        { is_purchasable: true }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      availability: 'in_stock',
      publicQuantity: 1,
      stockQuantity: 1,
    });
  });
});
