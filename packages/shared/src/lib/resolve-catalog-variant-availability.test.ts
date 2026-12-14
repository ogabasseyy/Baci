import { describe, expect, it } from 'vitest';
import { resolveCatalogVariantAvailability } from './resolve-catalog-variant-availability';
import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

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

  it('keeps serialized_then_unlimited and continue variants in tracked_unlimited mode even when is_purchasable=true is projected', () => {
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
      tracksOnHand: true,
      isPurchasable: true,
      sellWhenOutOfStock: true,
      publicQuantity: null,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 0 },
        {
          is_purchasable: true,
          effective_policy: 'serialized_then_unlimited',
          stock_quantity: 0,
        }
      )
    ).toMatchObject({
      mode: 'tracked_unlimited',
      tracksOnHand: true,
      isPurchasable: true,
      sellWhenOutOfStock: true,
      publicQuantity: null,
      stock: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 0 },
        {
          is_purchasable: true,
          inventory_tracking_policy: 'continue',
          stock_quantity: 2,
        }
      )
    ).toMatchObject({
      mode: 'tracked_unlimited',
      tracksOnHand: true,
      onHandQuantity: 2,
      isPurchasable: true,
      sellWhenOutOfStock: true,
      publicQuantity: null,
      stock: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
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

  it('lets explicit serialized available_units=0 win over stale is_purchasable=true while preserving projected purchasability when only scalar 0 is present', () => {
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
        {
          is_purchasable: true,
          effective_policy: 'serialized_strict',
          stock_quantity: 0,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      manageStock: true,
      sellWhenOutOfStock: false,
      availability: 'in_stock',
      publicQuantity: null,
      stock: 1,
      stockQuantity: 1,
    });
  });

  it('ignores zero available_units on non-serialized variants with scalar stock and fails closed when managed stock signals are missing', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true },
        {
          is_purchasable: true,
          effective_policy: 'off',
          stock_quantity: 5,
          available_units: 0,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      onHandQuantity: 5,
      publicQuantity: 5,
    });

    expect(
      resolveCatalogVariantAvailability({ manage_stock: true }, {})
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      onHandQuantity: 0,
      publicQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 5 },
        { effective_policy: 'serialized_strict', stock_quantity: null }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      onHandQuantity: 0,
      publicQuantity: 0,
    });

    for (const policy of ['deny', 'standard'] as const) {
      expect(
        resolveCatalogVariantAvailability(
          { manage_stock: true, stock_quantity: 5 },
          { effective_policy: policy, stock_quantity: null }
        )
      ).toMatchObject({
        mode: 'tracked_strict',
        isPurchasable: true,
        onHandQuantity: 5,
        publicQuantity: 5,
      });

      expect(
        resolveCatalogVariantAvailability(
          { manage_stock: true, stock_quantity: 5 },
          { effective_policy: policy, stock_quantity: null },
          { missingVariantStockPolicy: 'inherit_parent' }
        )
      ).toMatchObject({
        mode: 'tracked_strict',
        isPurchasable: true,
        onHandQuantity: 5,
        publicQuantity: 5,
      });

      expect(
        resolveCatalogVariantAvailability(
          { manage_stock: true, stock_quantity: 5 },
          { effective_policy: policy, stock_quantity: null },
          { missingVariantStockPolicy: 'zero' }
        )
      ).toMatchObject({
        mode: 'tracked_strict',
        isPurchasable: false,
        onHandQuantity: 0,
        publicQuantity: 0,
      });
    }
  });

  it('never leaks Infinity across JSON serialization boundaries for unmanaged or serialized_then_unlimited variants', () => {
    for (const variant of [
      { effective_policy: 'off', stock_quantity: 0 },
      {
        effective_policy: 'serialized_then_unlimited',
        available_units: 0,
        stock_quantity: 0,
      },
    ]) {
      const resolved = resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 0 },
        variant
      );
      expect(Number.isFinite(resolved.stock)).toBe(true);
      expect(Number.isFinite(resolved.stockQuantity)).toBe(true);
      expect(resolved.stockQuantity).toBe(UNBOUNDED_CATALOG_STOCK_QUANTITY);
      expect(JSON.parse(JSON.stringify(resolved))).toMatchObject({
        publicQuantity: null,
        stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      });
    }
  });
});
