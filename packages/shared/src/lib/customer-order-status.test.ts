import { describe, expect, it } from 'vitest';
import { getCustomerOrderStatusKey } from './customer-order-status';

describe('getCustomerOrderStatusKey', () => {
  it.each([
    ['processing', 'unpaid', 'bank_transfer', 'awaiting_payment'],
    ['confirmed', 'failed', 'klump', 'payment_failed'],
    ['processing', 'failed', 'pod', 'payment_failed'],
    ['processing', 'unpaid', 'pay_on_delivery', 'confirmed'],
    ['pending', 'pending', 'pod', 'placed'],
    ['processing', 'refunded', 'paystack', 'cancelled'],
    ['cancelled', 'paid', 'paystack', 'cancelled'],
    ['out_for_delivery', 'pending', 'pod', 'shipped'],
    ['delivered', 'failed', 'bank_transfer', 'delivered'],
    ['returned', 'refunded', 'paystack', 'returned'],
    ['processing', 'paid', 'credpal', 'confirmed'],
  ])('resolves %s / %s / %s as %s', (shipping, paymentStatus, paymentMethod, expected) => {
    expect(
      getCustomerOrderStatusKey(shipping, { paymentStatus, paymentMethod })
    ).toBe(expected);
  });

  it.each([
    'awaiting_payment',
    'payment_failed',
  ])('preserves an already projected %s status', (status) => {
    expect(getCustomerOrderStatusKey(status)).toBe(status);
  });
});
