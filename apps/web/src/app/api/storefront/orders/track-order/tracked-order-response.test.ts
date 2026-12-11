import { expect, it } from 'vitest';
import {
  buildTrackedOrderResponse,
  type TrackedOrder,
} from './tracked-order-response';

const order: TrackedOrder = {
  id: 'order-1',
  order_number: 'BAC-1',
  shipping_status: 'processing',
  payment_status: 'unpaid',
  payment_method: 'bank_transfer',
  subtotal: 2000,
  shipping_cost: 500,
  discount_amount: null,
  total: 2500,
  created_at: '2026-12-11T12:00:00.000Z',
  updated_at: '2026-12-11T12:00:00.000Z',
  customer_name: 'Ada',
  customer_email: 'ada@example.com',
  customer_phone: '08001234567',
  shipping_address: { address: 'Lagos' },
};

it('reports a processing transfer as awaiting payment with masked contact information', () => {
  const result = buildTrackedOrderResponse(order, undefined, true, false);

  expect(result.order.status).toBe('awaiting_payment');
  expect(result.order.inventory_confirmed).toBe(false);
  expect(result.order.shipping_status).toBe('processing');
  expect(result.estimated_delivery).toBeNull();
  expect(result.customer.email).toBe('ad***@example.com');
  expect(result.customer.phone).toBe('0800****67');
});

it('projects a paid processing order as confirmed on a token lookup', () => {
  const result = buildTrackedOrderResponse(
    { ...order, payment_status: 'paid' },
    undefined,
    false,
    true
  );
  expect(result.order.status).toBe('confirmed');
  expect(result.order.inventory_confirmed).toBe(true);
  expect(result.customer.email).toBe('ada@example.com');
  expect(result.customer.phone).toBe('08001234567');
});
