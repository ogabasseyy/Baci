import { describe, expect, it } from '@jest/globals';
import {
  CUSTOMER_ORDER_PROGRESS_STEPS,
  getCustomerOrderProgressIndex,
  getCustomerOrderProgressState,
  getCustomerOrderStatusKey,
  getCustomerOrderStatusMeta,
  getCustomerOrderStatusPalette,
  isCustomerOrderClosed,
} from './customer-order-status';

describe('customer order status helpers', () => {
  it('maps internal fulfillment states to customer-facing statuses', () => {
    expect(getCustomerOrderStatusKey('pending')).toBe('placed');
    expect(getCustomerOrderStatusKey('processing')).toBe('confirmed');
    expect(getCustomerOrderStatusKey('confirmed')).toBe('confirmed');
  });

  it('keeps payment pending while an unpaid transfer is processing', () => {
    expect(
      getCustomerOrderStatusKey('processing', {
        paymentStatus: 'unpaid',
        paymentMethod: 'bank_transfer',
      })
    ).toBe('awaiting_payment');
  });

  it('treats out for delivery as on the way', () => {
    expect(getCustomerOrderStatusKey('out_for_delivery')).toBe('shipped');
    expect(getCustomerOrderStatusMeta('out_for_delivery')).toMatchObject({
      label: 'Shipped',
      icon: 'car-outline',
    });
  });

  it('uses the merchant name in status copy when provided', () => {
    expect(
      getCustomerOrderStatusMeta('confirmed', 'Ogabassey').description
    ).toBe('Ogabassey has confirmed your order and is getting it ready.');
    expect(getCustomerOrderStatusMeta('shipped', 'Ogabassey').description).toBe(
      'Your order has left Ogabassey and is heading to you.'
    );
  });

  it('falls back to the generic merchant wording when no name is given', () => {
    expect(getCustomerOrderStatusMeta('confirmed').description).toBe(
      'The merchant has confirmed your order and is getting it ready.'
    );
    // Blank/whitespace names fall back too.
    expect(getCustomerOrderStatusMeta('shipped', '   ').description).toBe(
      'Your order has left the merchant and is heading to you.'
    );
  });

  it('maps terminal statuses consistently', () => {
    expect(getCustomerOrderStatusKey('cancelled')).toBe('cancelled');
    expect(getCustomerOrderStatusKey('refunded')).toBe('cancelled');
    expect(getCustomerOrderStatusKey('returned')).toBe('returned');
    expect(isCustomerOrderClosed('cancelled')).toBe(true);
    expect(isCustomerOrderClosed('returned')).toBe(true);
    expect(isCustomerOrderClosed('shipped')).toBe(false);
    expect(
      isCustomerOrderClosed('pending', {
        paymentStatus: 'cancelled',
        paymentMethod: 'credit_direct',
      })
    ).toBe(true);
    expect(
      isCustomerOrderClosed('pending', {
        paymentStatus: 'bnpl_pending',
        paymentMethod: 'credit_direct',
      })
    ).toBe(false);
  });

  it('returns consistent customer-facing status palettes', () => {
    expect(getCustomerOrderStatusPalette('pending')).toMatchObject({
      accent: '#DC2626',
    });
    expect(getCustomerOrderStatusPalette('processing')).toMatchObject({
      accent: '#2563EB',
    });
    expect(getCustomerOrderStatusPalette('shipped')).toMatchObject({
      accent: '#7C3AED',
    });
    expect(getCustomerOrderStatusPalette('delivered')).toMatchObject({
      accent: '#059669',
    });
  });

  it('returns progress indices only for active delivery states', () => {
    expect(getCustomerOrderProgressIndex('pending')).toBe(0);
    expect(getCustomerOrderProgressIndex('processing')).toBe(1);
    expect(getCustomerOrderProgressIndex('shipped')).toBe(2);
    expect(getCustomerOrderProgressIndex('delivered')).toBe(3);
    expect(getCustomerOrderProgressIndex('cancelled')).toBe(-1);
  });

  it('derives progress state for each customer step', () => {
    const shippedStates = CUSTOMER_ORDER_PROGRESS_STEPS.map((step) =>
      getCustomerOrderProgressState('shipped', step.key)
    );

    expect(shippedStates).toEqual([
      'completed',
      'completed',
      'current',
      'upcoming',
    ]);
  });

  it('shows Awaiting payment instead of Order placed for unpaid or pending non-POD orders', () => {
    expect(
      getCustomerOrderStatusKey('pending', {
        paymentStatus: 'unpaid',
        paymentMethod: 'credit_direct',
      })
    ).toBe('awaiting_payment');
    expect(
      getCustomerOrderStatusMeta('pending', 'Ogabassey', {
        paymentStatus: 'unpaid',
        paymentMethod: 'paystack',
      })
    ).toMatchObject({
      key: 'awaiting_payment',
      label: 'Awaiting payment',
      shortLabel: 'Unpaid',
    });
    expect(
      getCustomerOrderProgressIndex('pending', {
        paymentStatus: 'unpaid',
        paymentMethod: 'bank_transfer',
      })
    ).toBe(-1);

    expect(
      getCustomerOrderStatusKey('pending', {
        paymentStatus: 'failed',
        paymentMethod: 'paystack',
      })
    ).toBe('payment_failed');

    // Paid orders and Pay on Delivery orders still show Order placed.
    expect(
      getCustomerOrderStatusKey('pending', {
        paymentStatus: 'paid',
        paymentMethod: 'paystack',
      })
    ).toBe('placed');
    expect(
      getCustomerOrderStatusKey('pending', {
        paymentStatus: 'pending',
        paymentMethod: 'pay_on_delivery',
      })
    ).toBe('placed');
  });
});
