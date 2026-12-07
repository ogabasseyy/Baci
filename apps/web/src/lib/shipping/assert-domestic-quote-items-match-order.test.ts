import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { assertDomesticQuoteItemsMatchOrder } from './assert-domestic-quote-items-match-order';
import { resolveQuoteCatalogItems } from './resolve-quote-catalog-items';
import type { QuoteRequest, ShipmentItem } from './types';

const order = [
  {
    name: 'Phone',
    quantity: 2,
    price: 1000,
    fulfillment_data: { fulfillmentQuantity: 1 },
    product: {
      weight_value: 1,
      weight_unit: 'kg',
      dimensions: { length: 10, width: 5, height: 3 },
    },
  },
  {
    name: 'Case',
    quantity: 1,
    price: 100,
    fulfillment_data: { fulfillmentQuantity: 0 },
  },
];
const phone = {
  name: 'Phone',
  quantity: 2,
  value: 1000,
  weight: 1,
  length: 10,
  width: 5,
  height: 3,
};
const caseItem = { name: 'Case', quantity: 1, value: 100, weight: 1 };
function request(items: ShipmentItem[]): QuoteRequest {
  return {
    sessionId: 'order',
    shipmentType: 'domestic',
    receiver: {
      name: 'Buyer',
      phone: '08012345678',
      address: 'Street',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
    },
    items,
  };
}

describe('assertDomesticQuoteItemsMatchOrder', () => {
  it.each([
    [phone, caseItem],
    [{ ...phone, quantity: 1 }],
  ])('accepts a complete snapshot: %j', (...items) => {
    expect(() =>
      assertDomesticQuoteItemsMatchOrder(request(items), order, 1)
    ).not.toThrow();
  });
  it.each([
    [{ ...phone, quantity: 1 }, caseItem],
    [{ ...phone, name: 'Other' }, caseItem],
    [{ ...phone, weight: 2 }, caseItem],
    [{ ...phone, value: 999 }, caseItem],
    [{ ...phone, width: 6 }, caseItem],
    [phone, caseItem, caseItem],
  ])('rejects mixed, substituted or duplicated contents: %j', (...items) => {
    expect(() =>
      assertDomesticQuoteItemsMatchOrder(request(items), order, 1)
    ).toThrow('no longer matches');
  });

  it.each([
    { weightValue: 2, weightUnit: 'lb' },
    { weightValue: 16, weightUnit: 'oz' },
  ])('accepts domestic quotes hydrated for $weightValue $weightUnit products', async ({
    weightValue,
    weightUnit,
  }) => {
    const productId = '550e8400-e29b-41d4-a716-446655440000';
    const catalogRow = {
      id: productId,
      name: 'Scale Item',
      weight_value: weightValue,
      weight_unit: weightUnit,
      dimensions: { length: 12, width: 8, height: 4, unit: 'cm' },
      commodity_code: null,
    };
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [catalogRow], error: null }),
      })),
    } as unknown as SupabaseClient;

    const hydratedItems = await resolveQuoteCatalogItems(
      supabase,
      'merchant-1',
      [
        {
          product_id: productId,
          name: 'Scale Item',
          quantity: 1,
          weight: 1,
          value: 15_000,
        },
      ]
    );

    expect(() =>
      assertDomesticQuoteItemsMatchOrder(
        request(hydratedItems),
        [
          {
            name: 'Scale Item',
            quantity: 1,
            price: 15_000,
            product: catalogRow,
          },
        ],
        1
      )
    ).not.toThrow();
  });

  it('matches merchant manual order custom item names via catalog product name across original-quantity retries', async () => {
    const productId = '550e8400-e29b-41d4-a716-446655440000';
    const catalogRow = {
      id: productId,
      name: 'iPhone 15 Pro',
      weight_value: 2,
      weight_unit: 'lb',
      dimensions: { length: 16, width: 8, height: 4, unit: 'cm' },
      commodity_code: null,
    };
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [catalogRow], error: null }),
      })),
    } as unknown as SupabaseClient;

    const hydratedItems = await resolveQuoteCatalogItems(
      supabase,
      'merchant-1',
      [
        {
          product_id: productId,
          name: 'Custom Holiday Bundle',
          quantity: 2,
          weight: 1,
          value: 450_000,
        },
      ]
    );

    expect(() =>
      assertDomesticQuoteItemsMatchOrder(
        request(hydratedItems),
        [
          {
            name: 'Custom Holiday Bundle',
            quantity: 2,
            price: 450_000,
            fulfillment_data: { fulfillmentQuantity: 1 },
            product: catalogRow,
          },
        ],
        1
      )
    ).not.toThrow();
  });
});
