import { describe, expect, it } from 'vitest';
import {
  quotedShipmentItemWeight,
  toQuoteComparableOrderItems,
} from './to-quote-comparable-order-items';

describe('toQuoteComparableOrderItems', () => {
  it('preserves catalogName alongside custom order item names and converts lb weights', () => {
    const result = toQuoteComparableOrderItems([
      {
        name: 'Custom Holiday Bundle',
        quantity: 2,
        price: 450_000,
        fulfillment_data: { fulfillmentQuantity: 1 },
        product: {
          name: 'iPhone 15 Pro',
          weight_value: 2,
          weight_unit: 'lb',
          dimensions: { length: 16, width: 8, height: 4, unit: 'cm' },
        },
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: 'Custom Holiday Bundle',
      catalogName: 'iPhone 15 Pro',
      quantity: 1,
      price: 450_000,
      length: 16,
      width: 8,
      height: 4,
    });
    expect(result[0]?.weight).toBeCloseTo(0.90718474, 6);
  });

  it('converts oz product weight to kg via quotedShipmentItemWeight', () => {
    expect(
      quotedShipmentItemWeight({
        product: { weight_value: 16, weight_unit: 'oz' },
      })
    ).toBeCloseTo(0.45359237, 6);
  });
});
