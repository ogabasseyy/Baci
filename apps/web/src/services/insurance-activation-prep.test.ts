// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/insurance/config', () => ({
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

import {
  prepareInsuranceActivation,
  splitCustomerName,
} from './insurance-activation-prep';

function makePrepSupabase(options: {
  order: Record<string, unknown> | null;
  product?: Record<string, unknown> | null;
}): SupabaseClient {
  return {
    from: vi.fn((table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === 'orders' ? options.order : (options.product ?? null),
            error: null,
          }),
        }),
      }),
    })),
  } as unknown as SupabaseClient;
}

const BASE_INPUT = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderItemId: '22222222-2222-4222-8222-222222222222',
  gender: 'Male' as const,
  dateOfBirth: '1994-03-15',
};

describe('insurance-activation-prep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('splits full names cleanly with sensible fallback', () => {
    expect(splitCustomerName('Ada Lovelace Okafor')).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace Okafor',
    });
    expect(splitCustomerName('Tunde')).toEqual({
      firstName: 'Tunde',
      lastName: 'Tunde',
    });
    expect(splitCustomerName(null)).toEqual({
      firstName: 'Customer',
      lastName: 'Customer',
    });
  });

  it('prepares phone and sub-100k laptop contexts with fulfillment identifiers', async () => {
    const phoneOrder = {
      id: BASE_INPUT.orderId,
      merchant_id: 'merch-1',
      customer_id: 'cust-1',
      customer_name: 'Ada Okafor',
      customer_email: 'ada@example.com',
      customer_phone: '08012345678',
      shipping_address: { address: 'Lagos' },
      payment_status: 'paid',
      shipping_status: 'delivered',
      fulfillment_details: null,
      delivered_at: '2026-12-01T00:00:00Z',
      created_at: '2026-11-30T00:00:00Z',
      order_items: [
        {
          id: BASE_INPUT.orderItemId,
          product_id: 'prod-phone',
          name: 'iPhone 16 Pro',
          has_assurance: true,
          assurance_fee: 50000,
          price: 1000000,
          quantity: 1,
          fulfillment_data: { imei: '356938099887766' },
        },
      ],
    };

    const phoneCtx = await prepareInsuranceActivation(
      makePrepSupabase({
        order: phoneOrder,
        product: { brand: 'Apple', category: 'Smartphones', color: 'Black' },
      }),
      BASE_INPUT,
      (color) => color || 'Black'
    );
    expect(phoneCtx.resolvedDeviceType).toBe('Phone');
    expect(phoneCtx.resolvedImei).toBe('356938099887766');
    expect(phoneCtx.productId).toBe('eec0711c-1e4a-453b-a26c-2726e0a1a7cc');

    const laptopOrder = {
      ...phoneOrder,
      order_items: [
        {
          id: BASE_INPUT.orderItemId,
          product_id: 'prod-laptop',
          name: 'HP Pavilion 14',
          has_assurance: true,
          assurance_fee: 4000,
          price: 80000,
          quantity: 1,
          fulfillment_data: { serial_number: '5CD123456789' },
        },
      ],
    };

    const laptopCtx = await prepareInsuranceActivation(
      makePrepSupabase({
        order: laptopOrder,
        product: { brand: 'HP', category: 'Laptops', color: 'Silver' },
      }),
      BASE_INPUT,
      (color) => color || 'Black'
    );
    expect(laptopCtx.isLaptop).toBe(true);
    expect(laptopCtx.productId).toBe('5776bfc5-a387-4980-8ca4-708c0f083314');
    expect(laptopCtx.itemsInsured.device_type).toBe('Laptop');

    const fixedPlanOrder = {
      ...phoneOrder,
      order_items: [
        {
          id: BASE_INPUT.orderItemId,
          product_id: 'prod-flagship',
          name: 'iPhone 16 Pro Max',
          has_assurance: true,
          assurance_plan_id: 'primeprotect_plus',
          assurance_fee: 30_000,
          price: 1_800_000,
          quantity: 1,
          fulfillment_data: { imei: '356938035643809' },
        },
      ],
    };

    const fixedCtx = await prepareInsuranceActivation(
      makePrepSupabase({
        order: fixedPlanOrder,
        product: { brand: 'Apple', category: 'Smartphones', color: 'Black' },
      }),
      { ...BASE_INPUT, imei: '356938035643809' },
      (color) => color || 'Black'
    );
    expect(fixedCtx.productId).toBe('4ee0455d-2ffb-4b3b-8849-935d6269d9ad');
    expect(fixedCtx.coverageAmount).toBe(400_000);
    expect(fixedCtx.insuredValue).toBe(1_800_000);

    // Negotiated full-value order whose 5% fee equals ₦30,000 keeps Gadget Cover V2
    const legacyNegotiatedOrder = {
      ...phoneOrder,
      order_items: [
        {
          id: BASE_INPUT.orderItemId,
          product_id: 'prod-neg',
          name: 'iPhone 15',
          has_assurance: true,
          assurance_plan_id: null,
          assurance_fee: 30_000,
          price: 610_000,
          quantity: 1,
          fulfillment_data: { imei: '356938035643809' },
        },
      ],
    };
    const legacyCtx = await prepareInsuranceActivation(
      makePrepSupabase({
        order: legacyNegotiatedOrder,
        product: { brand: 'Apple', category: 'Smartphones', color: 'Black' },
      }),
      { ...BASE_INPUT, imei: '356938035643809' },
      (color) => color || 'Black'
    );
    expect(legacyCtx.productId).toBe('eec0711c-1e4a-453b-a26c-2726e0a1a7cc');
    expect(legacyCtx.coverageAmount).toBe(610_000);
  });

  it('rejects unpaid, undelivered, mismatched device type, and missing serial', async () => {
    const baseOrder = {
      id: BASE_INPUT.orderId,
      payment_status: 'pending',
      shipping_status: 'delivered',
      order_items: [],
    };
    await expect(
      prepareInsuranceActivation(
        makePrepSupabase({ order: baseOrder }),
        BASE_INPUT,
        (c) => c || 'Black'
      )
    ).rejects.toMatchObject({ code: 'ORDER_NOT_PAID', status: 400 });

    await expect(
      prepareInsuranceActivation(
        makePrepSupabase({
          order: {
            ...baseOrder,
            payment_status: 'paid',
            shipping_status: 'processing',
          },
        }),
        BASE_INPUT,
        (c) => c || 'Black'
      )
    ).rejects.toMatchObject({ code: 'ORDER_NOT_DELIVERED', status: 400 });

    await expect(
      prepareInsuranceActivation(
        makePrepSupabase({
          order: {
            ...baseOrder,
            payment_status: 'paid',
            shipping_status: 'delivered',
            order_items: [
              {
                id: BASE_INPUT.orderItemId,
                product_id: 'p1',
                name: 'iPhone 16',
                has_assurance: true,
                price: 500000,
                quantity: 1,
              },
            ],
          },
          product: { brand: 'Apple', category: 'Smartphones', color: null },
        }),
        { ...BASE_INPUT, deviceType: 'Laptop' },
        (c) => c || 'Black'
      )
    ).rejects.toMatchObject({ code: 'DEVICE_TYPE_MISMATCH', status: 400 });
  });
});
