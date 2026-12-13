import type { OrderData } from './track-order-types';

export function trackedOrderData(status = 'awaiting_payment'): OrderData {
  return {
    order: {
      id: 'order-1',
      order_number: 'BAC-1',
      status,
      payment_status: 'unpaid',
      created_at: '2026-12-11T12:00:00.000Z',
      updated_at: '2026-12-11T12:00:00.000Z',
      subtotal: 2000,
      shipping_cost: 500,
      discount_amount: 0,
      total: 2500,
      currency: 'NGN',
    },
    customer: { name: 'Ada Buyer', email: 'buyer@example.com', phone: '0800' },
    shipping_address: {
      address: '1 Main Street',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
    },
    items: [],
    timeline: [],
    shipping_tracking: null,
    estimated_delivery: null,
    merchant: { name: 'Shop', support_email: 'help@example.com' },
  };
}
