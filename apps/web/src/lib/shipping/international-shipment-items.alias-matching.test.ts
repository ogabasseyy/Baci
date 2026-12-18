import { describe, expect, it } from 'vitest';
import { assertInternationalQuoteMatchesOrder } from './international-quote-order-guard';
import { toInternationalShipmentItemsFromOrder } from './international-shipment-items';
import type { QuoteRequest } from './types';

const baseInternationalQuote: QuoteRequest = {
  sessionId: 'session-1',
  shipmentType: 'international',
  receiver: {
    name: 'Ada Receiver',
    phone: '+447700900123',
    email: 'ada@example.com',
    address: '10 Downing Street',
    city: 'London',
    state: 'Greater London',
    country: 'United Kingdom',
    countryCode: 'GB',
    postalCode: 'SW1A 2AA',
  },
  items: [],
};

describe('international-shipment-items catalog alias pairing', () => {
  it('preserves validated value pairing instead of letting catalog alias X steal X from Y', () => {
    const orderItems = [
      {
        name: 'Custom Y',
        quantity: 1,
        price: 200,
        product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
      },
      {
        name: 'Catalog X',
        quantity: 1,
        price: 100,
        product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
      },
    ];
    const quoteItems = [
      { name: 'Catalog X', quantity: 1, weight: 1, value: 100 },
      { name: 'Custom Y', quantity: 1, weight: 1, value: 200 },
    ];

    expect(() =>
      assertInternationalQuoteMatchesOrder(
        { ...baseInternationalQuote, items: quoteItems },
        {
          shipping_address: baseInternationalQuote.receiver,
          order_items: orderItems,
        }
      )
    ).not.toThrow();

    const shipmentItems = toInternationalShipmentItemsFromOrder(
      orderItems,
      quoteItems
    );

    expect(shipmentItems).toEqual([
      expect.objectContaining({ name: 'Custom Y', value: 200 }),
      expect.objectContaining({ name: 'Catalog X', value: 100 }),
    ]);
    expect(
      shipmentItems.reduce((sum, item) => sum + item.value * item.quantity, 0)
    ).toBe(300);
  });

  it('pairs hydrated catalog-name quotes by value when catalog aliases overlap', () => {
    const orderItems = [
      {
        name: 'Custom Y',
        quantity: 1,
        price: 200,
        product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
      },
      {
        name: 'Catalog X',
        quantity: 1,
        price: 100,
        product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
      },
    ];
    const quoteItems = [
      { name: 'Catalog X', quantity: 1, weight: 1, value: 100 },
      { name: 'Catalog X', quantity: 1, weight: 1, value: 200 },
    ];

    expect(
      toInternationalShipmentItemsFromOrder(orderItems, quoteItems)
    ).toEqual([
      expect.objectContaining({ name: 'Custom Y', value: 200 }),
      expect.objectContaining({ name: 'Catalog X', value: 100 }),
    ]);
  });

  it('matches hydrated catalog quotes for custom order item names', () => {
    const shipmentItems = toInternationalShipmentItemsFromOrder(
      [
        {
          name: 'Custom Holiday Bundle',
          quantity: 1,
          price: 450_000,
          product: {
            name: 'iPhone 15 Pro',
            weight_value: 1,
            weight_unit: 'kg',
          },
        },
      ],
      [{ name: 'iPhone 15 Pro', quantity: 1, weight: 1, value: 450_000 }]
    );

    expect(shipmentItems).toEqual([
      expect.objectContaining({
        name: 'Custom Holiday Bundle',
        weight: 1,
        value: 450_000,
      }),
    ]);
  });

  it('prefers exact order-item names over catalog aliases when falling back on unvalidated values', () => {
    const shipmentItems = toInternationalShipmentItemsFromOrder(
      [
        {
          name: 'Custom Y',
          quantity: 1,
          price: 200,
          product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
        },
        {
          name: 'Catalog X',
          quantity: 1,
          price: 100,
          product: { name: 'Catalog X', weight_value: 1, weight_unit: 'kg' },
        },
      ],
      [
        { name: 'Catalog X', quantity: 1, weight: 1, value: 90 },
        { name: 'Custom Y', quantity: 1, weight: 1, value: 180 },
      ]
    );

    expect(shipmentItems).toEqual([
      expect.objectContaining({ name: 'Custom Y', value: 180 }),
      expect.objectContaining({ name: 'Catalog X', value: 90 }),
    ]);
  });
});
