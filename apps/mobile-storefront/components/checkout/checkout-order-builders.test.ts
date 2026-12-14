import { describe, expect, it } from '@jest/globals';
import { buildOrderPayload } from '@/services/orders.payload';
import { CreateOrderRequestSchema } from '@/services/orders.schemas';
import {
  buildCheckoutOrderRequest,
  buildOrderShippingAddress,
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

describe('checkout order builders', () => {
  it('uses the quote canonical state when current casing differs', () => {
    expect(
      buildOrderShippingAddress({ ...address, state: 'abuja' }, 'door', {
        id: 'quote-1',
        displayName: 'GIGL Standard',
        price: 2500,
        provider: 'GIGL',
        receiverState: { requested: 'Abuja', quoted: 'FCT - Abuja' },
      }).state
    ).toBe('FCT - Abuja');
  });

  it('uses negotiated line prices but leaves expected_total to the API tax boundary', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'macbook-air-m1',
        name: 'MacBook Air M1',
        price: 690000,
        negotiatedPrice: 676200,
        negotiationStatus: 'accepted' as const,
        quantity: 1,
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 50715);

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'credit_direct',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
    });

    expect(request.items[0].price).toBe(676200);
    expect(request.subtotal).toBe(676200);
    expect(request.tax_amount).toBe(50715);
    // Mobile submits line prices only; the web API derives the payable total
    // server-side so tax/payment integrity never depends on client totals.
    expect(request.expected_total).toBeUndefined();
    expect(request.client_total).toBeUndefined();
  });

  it('ignores stale negotiated prices for best-price items when building orders', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'tecno-spark-50',
        brand: 'Tecno',
        name: 'Tecno Spark 50',
        price: 150000,
        negotiatedPrice: 147000,
        negotiationStatus: 'accepted' as const,
        quantity: 1,
        hasAssurance: true,
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 11250);

    const request = buildCheckoutOrderRequest({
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

    expect(request.items[0].price).toBe(150000);
    expect(request.items[0].assurance_fee).toBe(7500);
    expect(request.subtotal).toBe(150000);
    expect(request.expected_total).toBeUndefined();
    expect(request.client_total).toBeUndefined();
  });

  it('preserves selected condition and variant labels in order items', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'macbook-air-m2',
        name: '13" MacBook Air M2 (2022)',
        price: 690000,
        quantity: 1,
        condition: 'Open Box',
        variant_id: 'variant-open-box-512',
        variant_name: '512GB',
        variant_attributes: {
          storage: '512GB',
        },
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 0);

    const request = buildCheckoutOrderRequest({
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

    expect(request.items[0]).toEqual(
      expect.objectContaining({
        condition: 'Open Box',
        variant_id: 'variant-open-box-512',
        variant_name: '512GB',
        variant_attributes: {
          storage: '512GB',
        },
      })
    );
  });

  it('preserves expected_total through validation and payload serialization', () => {
    const parsed = CreateOrderRequestSchema.parse({
      customer_email: 'ada@example.com',
      customer_name: 'Ada Lovelace',
      customer_phone: '08012345678',
      items: [
        { id: 'product-1', name: 'MacBook Air M1', quantity: 1, price: 676200 },
      ],
      subtotal: 676200,
      shipping_fee: 0,
      tax_amount: 50715,
      expected_total: 726915,
      client_total: 726915,
      payment_method: 'credit_direct',
      shipping_address: address,
    });

    const payload = buildOrderPayload({
      merchantId: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      request: parsed,
    });

    expect(payload.expected_total).toBe(726915);
    expect(payload.client_total).toBe(726915);
  });

  it('keeps a selected GIGL station-pickup quote on pickup station orders', () => {
    const request = buildCheckoutOrderRequest({
      address: { ...address, city: 'Port Harcourt', state: 'Rivers' },
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'pickup_station',
      itemsSnapshot: [
        {
          id: 'line-1',
          product_id: 'product-1',
          slug: 'iphone-13',
          name: 'iPhone 13',
          price: 500000,
          quantity: 1,
        },
      ],
      paymentMethodForOrder: 'paystack',
      selectedQuote: {
        id: '5ec1bd0e-7838-4379-a9e6-d47167f1d0c9',
        displayName: 'GIG Logistics - Pickup at PORT HARCOURT',
        isStationPickup: true,
        price: 9493,
        provider: 'GIGL',
        stationAddress: 'GIGL Aba Road, Port Harcourt',
        stationName: 'PORT HARCOURT',
      },
      shippingProvider: 'GIGL',
      snapshot: createCheckoutSnapshot(
        [
          {
            id: 'line-1',
            product_id: 'product-1',
            slug: 'iphone-13',
            name: 'iPhone 13',
            price: 500000,
            quantity: 1,
          },
        ],
        9493,
        0
      ),
    });

    expect(request.selected_quote_id).toBe(
      '5ec1bd0e-7838-4379-a9e6-d47167f1d0c9'
    );
    expect(request.shipping_provider).toBe('GIGL');
    expect(request.shipping_fee).toBe(9493);
    expect(request.shipping_address.address).toBe('1 Test Street');
    expect(request.shipping_address.city).toBe('Port Harcourt');
    expect(request.shipping_address.state).toBe('Rivers');
  });

  it('serializes merchant delivery rates without a carrier quote id', () => {
    const rateId = '5ec1bd0e-7838-4379-a9e6-d47167f1d0c9';
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'iphone-13',
        name: 'iPhone 13',
        price: 500000,
        quantity: 1,
      },
    ];

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: {
        id: `mrate_${rateId}`,
        displayName: 'Lagos delivery',
        price: 1500,
        provider: 'MERCHANT',
      },
      shippingProvider: 'MERCHANT',
      snapshot: createCheckoutSnapshot(itemsSnapshot, 1500, 0),
    });

    expect(request.selected_quote_id).toBeUndefined();
    expect(request.shipping_provider).toBeUndefined();
    expect(request.shipping_rate_id).toBe(rateId);

    const payload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: CreateOrderRequestSchema.parse(request),
    });
    expect(payload).toMatchObject({
      selected_quote_id: null,
      shipping_provider: null,
      shipping_rate_id: rateId,
    });
  });

  it('serializes UUIDv7 merchant delivery rates through order validation', () => {
    const rateId = '018f3f20-2d7a-7cc0-8c4f-3c82a742d8c4';
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'iphone-13',
        name: 'iPhone 13',
        price: 500000,
        quantity: 1,
      },
    ];

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: {
        id: `mrate_${rateId}`,
        displayName: 'Lagos delivery',
        price: 1500,
        provider: 'MERCHANT',
      },
      shippingProvider: 'MERCHANT',
      snapshot: createCheckoutSnapshot(itemsSnapshot, 1500, 0),
    });

    expect(request).toMatchObject({
      selected_quote_id: undefined,
      shipping_provider: undefined,
      shipping_rate_id: rateId,
    });

    const payload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: CreateOrderRequestSchema.parse(request),
    });
    expect(payload).toMatchObject({
      selected_quote_id: null,
      shipping_provider: null,
      shipping_rate_id: rateId,
    });
  });

  it.each([
    'mrate_not-a-uuid',
    'merchant-rate-without-prefix',
  ])('rejects malformed merchant rate %s instead of submitting it', (quoteId) => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'iphone-13',
        name: 'iPhone 13',
        price: 500000,
        quantity: 1,
      },
    ];

    expect(() =>
      buildCheckoutOrderRequest({
        address,
        customerEmail: 'ada@example.com',
        customerName: 'Ada Lovelace',
        customerPhone: '08012345678',
        deliveryMethod: 'door',
        itemsSnapshot,
        paymentMethodForOrder: 'paystack',
        selectedQuote: {
          id: quoteId,
          displayName: 'Lagos delivery',
          price: 1500,
          provider: 'MERCHANT',
        },
        shippingProvider: 'MERCHANT',
        snapshot: createCheckoutSnapshot(itemsSnapshot, 1500, 0),
      })
    ).toThrow(
      'The selected merchant delivery option is invalid. Please refresh shipping options.'
    );
  });

  it('does not serialize a stale station-pickup quote on door orders', () => {
    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot: [
        {
          id: 'line-1',
          product_id: 'product-1',
          slug: 'iphone-13',
          name: 'iPhone 13',
          price: 500000,
          quantity: 1,
        },
      ],
      paymentMethodForOrder: 'paystack',
      selectedQuote: {
        id: 'station-quote',
        displayName: 'GIG Logistics - Pickup at PORT HARCOURT',
        isStationPickup: true,
        price: 9493,
        provider: 'GIGL',
      },
      shippingProvider: undefined,
      snapshot: createCheckoutSnapshot(
        [
          {
            id: 'line-1',
            product_id: 'product-1',
            slug: 'iphone-13',
            name: 'iPhone 13',
            price: 500000,
            quantity: 1,
          },
        ],
        0,
        0
      ),
    });

    expect(request.selected_quote_id).toBeUndefined();
    expect(request.shipping_address.address).toBe(address.address);
  });

  it('uses the merchant pickup address when no provider station quote is selected', () => {
    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'pickup_station',
      itemsSnapshot: [
        {
          id: 'line-1',
          product_id: 'product-1',
          slug: 'iphone-13',
          name: 'iPhone 13',
          price: 500000,
          quantity: 1,
        },
      ],
      paymentMethodForOrder: 'paystack',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot: createCheckoutSnapshot(
        [
          {
            id: 'line-1',
            product_id: 'product-1',
            slug: 'iphone-13',
            name: 'iPhone 13',
            price: 500000,
            quantity: 1,
          },
        ],
        0,
        0
      ),
    });

    expect(request.delivery_method).toBe('pickup');
    expect(request.selected_quote_id).toBeUndefined();
    expect(request.shipping_provider).toBeUndefined();
    expect(request.shipping_address).toEqual(address);
  });

  it('forwards quiz voucher fields end-to-end from the cart line to the API payload', () => {
    // Regression: mapCartItemsToOrderItems dropped condition/voucher_token/
    // voucher_award_id, silently breaking mobile prize redemption at checkout
    // even though the downstream payload builder forwards them.
    const voucherToken = `qv1.${'A'.repeat(220)}.${'B'.repeat(43)}`;
    const itemsSnapshot = [
      {
        id: 'line-prize',
        product_id: 'prod-prize',
        slug: 'iphone-15',
        name: 'iPhone 15 (Quiz Prize)',
        price: 0,
        quantity: 1,
        condition: 'new',
        voucher_token: voucherToken,
        voucher_award_id: '11111111-1111-4111-8111-111111111111',
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 0);

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'card',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
    });

    // Mapper must carry the voucher identity + raw condition enum.
    expect(request.items[0].condition).toBe('new');
    expect(request.items[0].voucher_token).toBe(voucherToken);
    expect(request.items[0].voucher_award_id).toBe(
      '11111111-1111-4111-8111-111111111111'
    );
    expect(request.items[0].price).toBe(0);

    // And the full chain: request validates + the API payload forwards them.
    const parsed = CreateOrderRequestSchema.parse(request);
    const payload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: parsed,
    });
    expect(payload.items[0].voucher_token).toBe(voucherToken);
    expect(payload.items[0].voucher_award_id).toBe(
      '11111111-1111-4111-8111-111111111111'
    );
    expect(payload.items[0].condition).toBe('new');
  });

  it('carries the exact condition-offer id through the order chain', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'product-1',
        slug: 'iphone-15-used',
        name: 'iPhone 15',
        price: 400000,
        quantity: 1,
        condition: 'used',
        offer_id: 'offer-used-b',
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 0);

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'card',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
    });

    expect(request.items[0].offer_id).toBe('offer-used-b');

    const parsed = CreateOrderRequestSchema.parse(request);
    const payload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: parsed,
    });
    expect(payload.items[0].offer_id).toBe('offer-used-b');
  });

  it('preserves minor-unit cent precision for bound assurance fees and checkout snapshot totals', () => {
    const itemsSnapshot = [
      {
        id: 'line-insured',
        product_id: 'prod-insured',
        slug: 'screen-guard',
        name: 'Screen Guard',
        price: 101,
        quantity: 1,
        hasAssurance: true,
        assuranceRate: 0.05,
      },
    ];
    const snapshot = createCheckoutSnapshot(itemsSnapshot, 0, 0);

    expect(snapshot.assuranceFee).toBe(5.05);
    expect(snapshot.subtotal).toBe(101);
    expect(snapshot.total).toBe(106.05);

    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'card',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot,
      sharedCartBinding: {
        cart_id: '22222222-2222-4222-8222-222222222222',
        cart_version: 1,
        checkout_generation: 1,
        checkout_session_id: '44444444-4444-4444-8444-444444444444',
      },
    });

    expect(request.items[0]).toMatchObject({
      cart_line_id: 'line-insured',
      has_assurance: true,
      assurance_fee: 5.05,
    });
  });

  it('forwards trimmed billing_company_name only for invoice orders', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: 'prod-1',
        slug: 'charger',
        name: 'Charger',
        price: 2400,
        quantity: 1,
      },
    ];
    const invoiceRequest = buildCheckoutOrderRequest({
      address,
      billingCompanyName: '  Access Bank Plc  ',
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'invoice',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot: createCheckoutSnapshot(itemsSnapshot, 0, 0),
    });
    expect(invoiceRequest.billing_company_name).toBe('Access Bank Plc');

    const invoicePayload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: CreateOrderRequestSchema.parse(invoiceRequest),
    });
    expect(invoicePayload).toMatchObject({
      payment_method: 'invoice',
      billing_company_name: 'Access Bank Plc',
    });

    const cardRequest = buildCheckoutOrderRequest({
      address,
      billingCompanyName: 'Access Bank Plc',
      invoiceDueDays: 3,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot: createCheckoutSnapshot(itemsSnapshot, 0, 0),
    });
    expect(cardRequest.billing_company_name).toBeUndefined();
    expect(cardRequest.invoice_due_days).toBeUndefined();

    const dueDaysInvoiceRequest = buildCheckoutOrderRequest({
      address,
      invoiceDueDays: 3,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'invoice',
      selectedQuote: undefined,
      shippingProvider: undefined,
      snapshot: createCheckoutSnapshot(itemsSnapshot, 0, 0),
    });
    expect(dueDaysInvoiceRequest.invoice_due_days).toBe(3);

    const dueDaysPayload = buildOrderPayload({
      merchantId: 'merchant-1',
      request: CreateOrderRequestSchema.parse(dueDaysInvoiceRequest),
    });
    expect(dueDaysPayload).toMatchObject({
      payment_method: 'invoice',
      invoice_due_days: 3,
    });
  });

  it('does not send a GoFaster air quote ID when deliveryMethod is door', () => {
    const itemsSnapshot = [
      {
        id: 'line-1',
        product_id: '550e8400-e29b-41d4-a716-446655440000',
        slug: 'iphone-15',
        name: 'iPhone 15',
        price: 500000,
        quantity: 1,
      },
    ];
    const request = buildCheckoutOrderRequest({
      address,
      customerEmail: 'ada@example.com',
      customerName: 'Ada Lovelace',
      customerPhone: '08012345678',
      deliveryMethod: 'door',
      itemsSnapshot,
      paymentMethodForOrder: 'paystack',
      selectedQuote: {
        id: '11111111-1111-4111-8111-111111111111',
        displayName: 'GIGL GoFaster',
        provider: 'GIGL',
        serviceTier: 'GoFaster',
        price: 15000,
      },
      shippingProvider: 'GIGL',
      snapshot: createCheckoutSnapshot(itemsSnapshot, 0, 0),
    });

    expect(request.selected_quote_id).toBeUndefined();
    expect(request.shipping_provider).toBeUndefined();
  });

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
