import { describe, expect, it } from '@jest/globals';
import {
  buildCheckoutOrderRequest,
  createCheckoutSnapshot,
} from './checkout-order-builders';

const address = {
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: '08012345678',
  address: '1 Test Street',
  city: 'Lagos',
  state: 'Lagos',
};

describe('checkout order builders assurance splitting', () => {
  it('splits unbound multi-unit assured items into single units in buildCheckoutOrderRequest while keeping bound shared-cart lines 1:1', () => {
    const itemsSnapshot = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
        product_id: '550e8400-e29b-41d4-a716-446655440000',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 500000,
        quantity: 2,
        hasAssurance: true,
        offer_id: 'offer-1',
        variant_attributes: { color: 'Black' },
        voucher_token: 'tok-1',
        voucher_award_id: 'award-1',
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002',
        product_id: '550e8400-e29b-41d4-a716-446655440001',
        slug: 'usb-c-cable',
        name: 'USB-C Cable',
        price: 5000,
        quantity: 3,
        hasAssurance: false,
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 0);

    const unbound = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
    });

    expect(unbound.items).toHaveLength(3);
    expect(unbound.items[0]).toMatchObject({
      product_id: '550e8400-e29b-41d4-a716-446655440000',
      quantity: 1,
      has_assurance: true,
      assurance_fee: 25000,
      offer_id: 'offer-1',
      voucher_token: 'tok-1',
      voucher_award_id: 'award-1',
    });
    expect(unbound.items[1]).toMatchObject({
      product_id: '550e8400-e29b-41d4-a716-446655440000',
      quantity: 1,
      has_assurance: true,
      assurance_fee: 25000,
    });
    expect(unbound.items[2]).toMatchObject({
      product_id: '550e8400-e29b-41d4-a716-446655440001',
      quantity: 3,
      has_assurance: false,
      assurance_fee: 0,
    });

    const bound = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
      sharedCartBinding: {
        cart_id: 'cccccccc-cccc-4ccc-8ccc-000000000003',
        checkout_session_id: 'dddddddd-dddd-4ddd-8ddd-000000000004',
        checkout_generation: 1,
        cart_version: 2,
      },
    });

    expect(bound.items).toHaveLength(2);
    expect(bound.items[0]).toMatchObject({
      cart_line_id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
      quantity: 2,
      has_assurance: true,
      assurance_fee: 50000,
    });
  });
});
