import { describe, expect, it } from 'vitest';
import { resolveCatalogProductAvailability } from './resolve-catalog-product-availability';
import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

describe('resolveCatalogProductAvailability', () => {
  it('treats unmanaged products as purchasable with null publicQuantity', () => {
    const resolved = resolveCatalogProductAvailability({
      manage_stock: false,
      stock_quantity: 0,
      status: 'active',
    });

    expect(resolved).toMatchObject({
      mode: 'unmanaged',
      availability: 'in_stock',
      schemaAvailability: 'https://schema.org/InStock',
      isPurchasable: true,
      sellWhenOutOfStock: true,
      publicQuantity: null,
    });
  });

  it('supports tracked_unlimited partner-backed policies when on-hand quantity hits zero', () => {
    for (const policy of ['continue', 'serialized_then_unlimited'] as const) {
      const resolved = resolveCatalogProductAvailability({
        manage_stock: true,
        inventory_tracking_policy: policy,
        stock_quantity: 0,
        status: 'active',
      });

      expect(resolved).toMatchObject({
        mode: 'tracked_unlimited',
        isPurchasable: true,
        tracksOnHand: true,
        sellWhenOutOfStock: true,
        onHandQuantity: 0,
        publicQuantity: null,
      });
    }
  });

  it('marks inactive or depleted tracked_strict products as not purchasable', () => {
    expect(
      resolveCatalogProductAvailability({
        manage_stock: false,
        stock_quantity: 10,
        status: 'archived',
      })
    ).toMatchObject({
      mode: 'inactive',
      isPurchasable: false,
      schemaAvailability: 'https://schema.org/OutOfStock',
    });

    expect(
      resolveCatalogProductAvailability({
        manage_stock: true,
        stock_quantity: 0,
        status: 'active',
      })
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      publicQuantity: 0,
    });
  });

  it('ignores non-serialized available_units so stale zero or positive values cannot override scalar stock', () => {
    expect(
      resolveCatalogProductAvailability({
        manage_stock: true,
        inventory_tracking_policy: 'deny',
        stock_quantity: 4,
        available_units: 0,
        status: 'active',
      })
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      onHandQuantity: 4,
      publicQuantity: 4,
    });
  });

  it('never leaks Infinity across JSON serialization boundaries for unmanaged or serialized_then_unlimited products', () => {
    for (const candidate of [
      { manage_stock: false, stock_quantity: 0, status: 'active' },
      {
        manage_stock: true,
        inventory_tracking_policy: 'serialized_then_unlimited',
        available_units: 0,
        stock_quantity: 0,
        status: 'active',
      },
    ]) {
      const resolved = resolveCatalogProductAvailability(candidate);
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
