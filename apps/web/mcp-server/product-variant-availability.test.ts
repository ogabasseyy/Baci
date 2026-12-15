import { describe, expect, it } from 'vitest';
import { getMcpVariantAvailability } from './product-variant-availability';

describe('getMcpVariantAvailability', () => {
  it('resolves tracked strict and partner-backed variant availability without unconfirmed fallback', () => {
    expect(
      getMcpVariantAvailability(
        { manage_stock: false, stock_quantity: 0 },
        { stock_quantity: 0 }
      )
    ).toEqual({
      availability: 'in_stock',
      isPurchasable: true,
      label: 'In Stock',
      publicQuantity: null,
    });

    expect(
      getMcpVariantAvailability(
        { manage_stock: true, stock_quantity: 5 },
        { stock_quantity: 0 }
      )
    ).toEqual({
      availability: 'out_of_stock',
      isPurchasable: false,
      label: 'Out of Stock',
      publicQuantity: 0,
    });
  });
});
