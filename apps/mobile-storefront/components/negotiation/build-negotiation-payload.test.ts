import { expect, it } from '@jest/globals';
import { buildNegotiationPayload } from './build-negotiation-payload';

const input = {
  type: 'single',
  currentPrice: 100000,
  merchantId: 'merchant',
  itemInfo: {
    id: 'product',
    currentPrice: 100000,
    name: 'Phone',
    variantId: 'blue',
  },
  customerContact: {
    errorMessage: null,
    userId: 'buyer',
    normalizedEmail: 'buyer@example.com',
    normalizedPhone: '2348031234567',
  },
  offer: '₦82,000',
} satisfies Parameters<typeof buildNegotiationPayload>[0];

it('binds a formatted single offer to the merchant, buyer and selected variant', () => {
  expect(buildNegotiationPayload(input)).toEqual({
    merchant_id: 'merchant',
    customer_id: 'buyer',
    customer_email: 'buyer@example.com',
    customer_phone: '2348031234567',
    type: 'single',
    status: 'pending',
    item_info: {
      id: 'product',
      name: 'Phone',
      current_price: 100000,
      variant_id: 'blue',
    },
    offered_price: 82000,
    cart_snapshot: null,
  });
});

it('requires cart lines for a total offer', () => {
  expect(
    buildNegotiationPayload({ ...input, type: 'total', cartItems: [] })
  ).toBeNull();
});

it('uses the cart summary and default offer when a guest leaves the price blank', () => {
  const payload = buildNegotiationPayload({
    ...input,
    type: 'total',
    offer: '',
    customerContact: {
      ...input.customerContact,
      userId: null,
      normalizedEmail: null,
    },
    cartItems: [
      {
        id: 'line',
        slug: 'case',
        product_id: 'case',
        name: 'Case',
        price: 50000,
        quantity: 2,
      },
    ],
  });
  expect(payload).toMatchObject({
    type: 'total',
    customer_id: null,
    customer_email: null,
    customer_phone: '2348031234567',
    offered_price: 90000,
    cart_snapshot: [
      { product_id: 'case', name: 'Case', price: 50000, quantity: 2 },
    ],
    item_info: { current_price: 100000 },
  });
  expect(payload?.item_info).not.toHaveProperty('variant_id');
});
