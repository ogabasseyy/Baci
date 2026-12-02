import { describe, expect, it } from 'vitest';
import { payOnDeliveryPaymentMethod } from './payment-method';

describe('payOnDeliveryPaymentMethod', () => {
  it.each([
    'pod',
    'pay_on_delivery',
    ' POD ',
    'Pay_On_Delivery',
  ])('normalizes %s to pay_on_delivery', (value) => {
    expect(payOnDeliveryPaymentMethod.normalize(value)).toBe('pay_on_delivery');
    expect(payOnDeliveryPaymentMethod.isPayOnDelivery(value)).toBe(true);
  });

  it.each([
    'card',
    'paystack',
    'bank_transfer',
    '',
    '   ',
    null,
    undefined,
    1,
  ])('rejects non-POD value %s', (value) => {
    expect(payOnDeliveryPaymentMethod.normalize(value)).toBeNull();
    expect(payOnDeliveryPaymentMethod.isPayOnDelivery(value)).toBe(false);
  });
});
