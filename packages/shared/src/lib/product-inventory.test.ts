import { describe, expect, it } from 'vitest';
import {
  getEffectiveProductStock,
  getProductLowStockThreshold,
  getProductStockBucket,
  normalizeProductInventory,
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  toNonNegativeInteger,
  UNBOUNDED_CATALOG_STOCK_QUANTITY,
} from './product-inventory';

describe('product inventory helpers (single source of truth)', () => {
  it('coerces numeric values into non-negative integers', () => {
    expect(toNonNegativeInteger('12.9')).toBe(12);
    expect(toNonNegativeInteger(-3)).toBe(0);
    expect(toNonNegativeInteger(Number.NaN)).toBe(0);
  });

  it('prefers legacy stock when stock_quantity drifted to zero', () => {
    expect(getEffectiveProductStock({ stock: 9, stock_quantity: 0 })).toBe(9);
  });

  it('falls back to the default low-stock threshold when none is configured', () => {
    expect(getProductLowStockThreshold({ low_stock_threshold: null })).toBe(5);
  });

  it('classifies stock buckets consistently including strict and partner-backed policies', () => {
    expect(
      getProductStockBucket({
        manage_stock: false,
        stock_quantity: 0,
      })
    ).toBe('unmanaged');
    expect(
      getProductStockBucket({
        manage_stock: null,
        stock_quantity: 0,
      })
    ).toBe('unmanaged');
    expect(
      getProductStockBucket({
        manage_stock: true,
        stock_quantity: 2,
        low_stock_threshold: 3,
      })
    ).toBe('low_stock');
    expect(
      getProductStockBucket({
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 0,
      })
    ).toBe('out_of_stock');
    expect(
      getProductStockBucket({
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 2,
        low_stock_threshold: 3,
      })
    ).toBe('low_stock');
    expect(
      getProductStockBucket({
        manage_stock: false,
        inventory_tracking_policy: 'serialized_then_unlimited',
        available_units: 0,
        stock_quantity: 0,
      })
    ).toBe('out_of_stock');
    expect(
      getProductStockBucket({
        manage_stock: false,
        inventory_tracking_policy: 'serialized_then_unlimited',
        available_units: 8,
        stock_quantity: 0,
      })
    ).toBe('in_stock');
    expect(
      getProductStockBucket({
        manage_stock: false,
        inventory_tracking_policy: 'serialized_strict',
        available_units: 0,
        stock_quantity: 5,
      })
    ).toBe('out_of_stock');
    expect(
      getProductStockBucket({
        status: 'draft',
        manage_stock: true,
        stock_quantity: 10,
      })
    ).toBe('in_stock');
    expect(
      getProductStockBucket({
        status: 'archived',
        manage_stock: false,
        stock_quantity: 10,
      })
    ).toBe('unmanaged');
  });

  it('treats missing manage_stock as unmanaged so callers must populate the field', () => {
    expect(
      getProductStockBucket({
        stock: 0,
        stock_quantity: 0,
      })
    ).toBe('unmanaged');
  });

  it('normalizes stock columns to the same effective value', () => {
    expect(
      normalizeProductInventory({
        stock: 7,
        stock_quantity: 0,
        manage_stock: true,
      })
    ).toMatchObject({
      stock: 7,
      stock_quantity: 7,
      manage_stock: true,
    });
  });

  it('keeps tracked partner-backed products (continue / serialized_then_unlimited) sellable at 0 shelf units while preserving onHandQuantity', () => {
    const partnerBacked = resolveCatalogProductAvailability({
      manage_stock: true,
      inventory_tracking_policy: 'continue',
      stock_quantity: 0,
    });
    expect(partnerBacked).toMatchObject({
      mode: 'tracked_unlimited',
      availability: 'in_stock',
      schemaAvailability: 'https://schema.org/InStock',
      isPurchasable: true,
      tracksOnHand: true,
      sellWhenOutOfStock: true,
      onHandQuantity: 0,
      publicQuantity: null,
    });
    const serializedUnlimited = resolveCatalogProductAvailability({
      manage_stock: true,
      inventory_tracking_policy: 'serialized_then_unlimited',
      available_units: 0,
      stock_quantity: 0,
    });
    expect(serializedUnlimited).toMatchObject({
      mode: 'tracked_unlimited',
      availability: 'in_stock',
      isPurchasable: true,
      sellWhenOutOfStock: true,
      onHandQuantity: 0,
    });
  });

  it('marks archived products and variants unavailable regardless of manage_stock', () => {
    expect(
      resolveCatalogProductAvailability({
        status: 'archived',
        manage_stock: false,
        stock_quantity: 0,
      })
    ).toMatchObject({
      mode: 'inactive',
      availability: 'out_of_stock',
      schemaAvailability: 'https://schema.org/OutOfStock',
      isPurchasable: false,
      publicQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { status: 'archived', manage_stock: false },
        { stock_quantity: 5 }
      )
    ).toMatchObject({
      mode: 'inactive',
      availability: 'out_of_stock',
      isPurchasable: false,
      publicQuantity: 0,
    });
  });

  it('resolves variant policies consistently across off, standard, serialized_strict, and serialized_then_unlimited', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock: 0 },
        {
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 4,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      availability: 'out_of_stock',
      schemaAvailability: 'https://schema.org/OutOfStock',
      publicQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock: 0 },
        { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 }
      )
    ).toMatchObject({
      mode: 'tracked_unlimited',
      isPurchasable: true,
      availability: 'in_stock',
      schemaAvailability: 'https://schema.org/InStock',
      publicQuantity: null,
      stock: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
    });
  });

  it('pins intentional dual-column legacy stock fallback (matching main feed-stock, seo-utils, and product-stock contracts) while resolving 0 when stock_quantity=0 is projected alone', () => {
    expect(
      resolveCatalogProductAvailability({
        status: 'active',
        manage_stock: true,
        stock_quantity: 0,
        stock: 5,
      })
    ).toMatchObject({
      mode: 'tracked_strict',
      availability: 'in_stock',
      schemaAvailability: 'https://schema.org/InStock',
      isPurchasable: true,
      onHandQuantity: 5,
      publicQuantity: 5,
    });
    expect(
      resolveCatalogProductAvailability({
        status: 'active',
        manage_stock: true,
        stock_quantity: 0,
      })
    ).toMatchObject({
      mode: 'tracked_strict',
      availability: 'out_of_stock',
      schemaAvailability: 'https://schema.org/OutOfStock',
      isPurchasable: false,
      onHandQuantity: 0,
      publicQuantity: 0,
    });
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, stock_quantity: 0, stock: 5 },
        { stock_quantity: 0 }
      )
    ).toMatchObject({
      isPurchasable: false,
      publicQuantity: 0,
    });
  });

  it('distinguishes omitted stock projections from authoritative stock_quantity=0 on standard/deny variants with is_purchasable=true', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, inventory_tracking_policy: 'standard' },
        { stock_quantity: 0, is_purchasable: true }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      stockQuantity: 0,
      publicQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, inventory_tracking_policy: 'deny' },
        { stock_quantity: 0, is_purchasable: true }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      stockQuantity: 0,
    });

    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: true, inventory_tracking_policy: 'standard' },
        { is_purchasable: true }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: true,
      stockQuantity: 1,
    });
  });
});
