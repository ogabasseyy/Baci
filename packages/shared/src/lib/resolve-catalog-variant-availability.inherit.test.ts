import { describe, expect, it } from 'vitest';
import { resolveCatalogVariantAvailability } from './resolve-catalog-variant-availability';

describe('resolveCatalogVariantAvailability 4-level inherit chain', () => {
  it('resolves variant concrete inventory_tracking_policy when variant effective_policy is inherit', () => {
    expect(
      resolveCatalogVariantAvailability(
        { manage_stock: false, stock_quantity: 9 },
        {
          effective_policy: 'inherit',
          inventory_tracking_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 5,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      onHandQuantity: 0,
      publicQuantity: 0,
    });
  });

  it('resolves parent concrete inventory_tracking_policy when variant and parent effective_policy are inherit', () => {
    expect(
      resolveCatalogVariantAvailability(
        {
          manage_stock: true,
          effective_policy: 'inherit',
          inventory_tracking_policy: 'deny',
          stock_quantity: 0,
        },
        {
          effective_policy: 'inherit',
          inventory_tracking_policy: 'inherit',
          stock_quantity: null,
        }
      )
    ).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      onHandQuantity: 0,
      publicQuantity: 0,
    });
  });
});
