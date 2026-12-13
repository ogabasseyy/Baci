import { describe, expect, it } from '@jest/globals';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { getOrderPaymentResumeInfo } from './order-payment-resume-info';

const baseOrder: OrderDetails = {
  id: '296667b4-f3d5-430a-b13d-6574770b31a6',
  customer_id: 'cust-1',
  merchant_id: 'merchant-1',
  customer_email: 'princejackson929@gmail.com',
  customer_name: 'Prince Davis',
  customer_phone: '+2347054591055',
  currency: 'NGN',
  delivery_method: 'pickup_station',
  order_number: 'ORD-261210-00PF-6',
  shipping_status: 'pending',
  subtotal: 477045.46,
  shipping_fee: 17000,
  tax_amount: 34090.91,
  discount_amount: 4886.37,
  total: 523250,
  amount_paid: 0,
  wallet_amount_used: 0,
  payment_method: 'credit_direct',
  payment_status: 'bnpl_pending',
  created_at: '2026-12-10T19:23:46.333Z',
  updated_at: '2026-12-10T19:24:10.785Z',
  cancelled_at: null,
  shipping_address: {
    name: 'Prince Davis',
    phone: '+2347054591055',
    address: 'Presbyterian Drive, Nyanghasa, Atimbo.',
    city: 'Calabar',
    state: 'Cross River',
  },
  tracking_token: '5ac58906-7062-4aa8-abf8-820dbcb7',
  shipping_provider: 'GIGL',
  items: [],
};

describe('getOrderPaymentResumeInfo', () => {
  it('returns Credit Direct resume info for bnpl_pending orders', () => {
    expect(getOrderPaymentResumeInfo(baseOrder)).toMatchObject({
      method: 'credit_direct',
      statusKey: 'awaiting_payment',
      payableAmount: 523250,
      title: 'Complete your payment',
      buttonLabel: 'Continue Credit Direct Payment',
    });
  });

  it('returns retry copy for failed Paystack orders', () => {
    expect(
      getOrderPaymentResumeInfo({
        ...baseOrder,
        payment_method: 'paystack',
        payment_status: 'failed',
      })
    ).toMatchObject({
      method: 'paystack',
      statusKey: 'payment_failed',
      title: 'Retry your payment',
      buttonLabel: 'Retry Payment',
    });
  });

  it('returns bank transfer resume copy for unpaid bank transfers', () => {
    expect(
      getOrderPaymentResumeInfo({
        ...baseOrder,
        payment_method: 'bank_transfer',
        payment_status: 'unpaid',
      })
    ).toMatchObject({
      method: 'bank_transfer',
      buttonLabel: 'View Transfer Details & Pay',
    });
  });

  it('returns crypto copy for unpaid Juicyway orders', () => {
    expect(
      getOrderPaymentResumeInfo({
        ...baseOrder,
        payment_method: 'juicyway',
        payment_status: 'unpaid',
      })
    ).toMatchObject({
      method: 'juicyway',
      buttonLabel: 'Pay with Crypto',
    });
  });

  it('subtracts prior wallet credit and partial payment when computing payable balance', () => {
    expect(
      getOrderPaymentResumeInfo({
        ...baseOrder,
        payment_method: 'paystack',
        payment_status: 'partially_paid',
        total: 100000,
        amount_paid: 40000,
        wallet_amount_used: 0,
      })
    ).toMatchObject({
      payableAmount: 60000,
    });
  });

  it.each([
    [
      'oxygen order (handled by OxygenOrderResume)',
      { payment_method: 'oxygen', payment_status: 'unpaid' },
    ],
    [
      'retired CredPal order',
      { payment_method: 'credpal', payment_status: 'bnpl_pending' },
    ],
    [
      'pay on delivery order',
      { payment_method: 'pay_on_delivery', payment_status: 'unpaid' },
    ],
    ['paid order', { payment_method: 'paystack', payment_status: 'paid' }],
    [
      'bnpl_approved order',
      { payment_method: 'credit_direct', payment_status: 'bnpl_approved' },
    ],
    [
      'cancelled payment_status',
      { payment_method: 'credit_direct', payment_status: 'cancelled' },
    ],
    ['cancelled_at timestamp', { cancelled_at: '2026-12-11T00:00:00Z' }],
    ['zero balance', { total: 0 }],
  ])('returns null for %s', (_label, overrides) => {
    expect(
      getOrderPaymentResumeInfo({
        ...baseOrder,
        ...overrides,
      })
    ).toBeNull();
  });
});
