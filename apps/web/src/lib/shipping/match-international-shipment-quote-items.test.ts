import { describe, expect, it } from 'vitest';
import { matchInternationalOrderItemsToQuote } from './match-international-shipment-quote-items';

describe('matchInternationalOrderItemsToQuote', () => {
  it('reuses a validated quote assignment without re-matching by alias', () => {
    const orderItems = [
      {
        name: 'Custom Y',
        quantity: 1,
        price: 200,
        product: { name: 'Catalog X' },
      },
      {
        name: 'Catalog X',
        quantity: 1,
        price: 100,
        product: { name: 'Catalog X' },
      },
    ];
    const quoteItems = [
      { name: 'Catalog X', quantity: 1, weight: 1, value: 100 },
      { name: 'Custom Y', quantity: 1, weight: 1, value: 200 },
    ];

    expect(
      matchInternationalOrderItemsToQuote(
        orderItems,
        quoteItems,
        () => true,
        [1, 0]
      )
    ).toEqual([quoteItems[1], quoteItems[0]]);
  });

  it('prefers exact names over catalog aliases when falling back', () => {
    const orderItems = [
      {
        name: 'Custom Y',
        quantity: 1,
        price: 200,
        product: { name: 'Catalog X' },
      },
      {
        name: 'Catalog X',
        quantity: 1,
        price: 100,
        product: { name: 'Catalog X' },
      },
    ];
    const quoteItems = [
      { name: 'Catalog X', quantity: 1, weight: 1, value: 90 },
      { name: 'Custom Y', quantity: 1, weight: 1, value: 180 },
    ];

    expect(
      matchInternationalOrderItemsToQuote(orderItems, quoteItems, () => true)
    ).toEqual([quoteItems[1], quoteItems[0]]);
  });
});
