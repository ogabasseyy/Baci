import { describe, expect, it } from 'vitest';
import { getStorefrontVariantAgentAvailability } from './get-storefront-variant-agent-availability';

describe('getStorefrontVariantAgentAvailability', () => {
  it('resolves tracked strict and unlimited variant availability via the catalog SSoT', () => {
    expect(
      getStorefrontVariantAgentAvailability(
        {
          manage_stock: false,
          inventory_tracking_policy: 'serialized_strict',
          stock: 0,
        },
        {
          effective_policy: 'serialized_strict',
          available_units: 3,
          stock_quantity: 0,
        }
      )
    ).toEqual({
      availability: 'in_stock',
      inventory_policy: 'tracked',
      is_purchasable: true,
      quantity_available: 3,
      stock: 3,
    });

    expect(
      getStorefrontVariantAgentAvailability(
        { manage_stock: true, stock: 5 },
        {
          effective_policy: 'serialized_then_unlimited',
          available_units: 0,
          stock_quantity: 0,
        }
      )
    ).toEqual({
      availability: 'in_stock',
      inventory_policy: 'untracked',
      is_purchasable: true,
      quantity_available: null,
      stock: 0,
    });
  });
});
