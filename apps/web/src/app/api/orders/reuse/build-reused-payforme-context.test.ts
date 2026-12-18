import { describe, expect, it } from 'vitest';
import {
  buildReusedPayformeNotificationContext,
  toReceiptVirtualAccount,
} from './build-reused-payforme-context';

describe('buildReusedPayformeNotificationContext', () => {
  it('builds a Pay for Me immediate notification context and detects unexpired DVA accounts', () => {
    const futureExpiry = new Date(Date.now() + 86_400_000).toISOString();
    const result = buildReusedPayformeNotificationContext({
      supabase: {} as never,
      merchant: {
        business_name: 'Ogabassey',
        slug: 'ogabassey',
        phone: '+2348000000000',
        support_email: 'support@ogabassey.com',
        email_sender_name: 'Ogabassey',
        tax_identification_number: 'TIN-1',
        cac_rc_number: 'RC-1',
        payout_currency: 'NGN',
      },
      merchantId: 'merchant-1',
      order: {
        id: 'order-1',
        order_number: 'ORD-100',
        tracking_token: 'trk-100',
        customer_id: 'cust-1',
      },
      trackedOrder: {
        id: 'order-1',
        order_number: 'ORD-100',
        created_at: '2026-12-01T10:00:00.000Z',
        currency: 'NGN',
        subtotal: 180000,
        shipping_cost: 20000,
        total: 200000,
        amount_paid: 0,
        wallet_ledger_used: 50000,
        savings_ledger_used: 0,
        payment_status: 'unpaid',
        customer_name: 'Ada Lovelace',
        customer_email: 'ada@example.test',
        customer_phone: '08012345678',
        shipping_address: {
          address_line1: '12 Adeola Odeku',
          city: 'Lagos',
          state: 'LA',
          country_code: 'NG',
        },
        items: [
          {
            name: 'iPhone 16',
            quantity: 1,
            price: 180000,
          },
        ],
        payment_accounts: [
          {
            account_number: '9988776655',
            account_name: 'Ogabassey / Ada',
            bank_name: 'Wema Bank',
            provider: 'paystack',
            expires_at: futureExpiry,
          },
        ],
      },
      customerEmail: 'ada@example.test',
      trackingToken: 'trk-100',
    });

    expect(result.orderNum).toBe('ORD-100');
    expect(result.orderTotal).toBe(200000);
    expect(result.amountDueToGateway).toBe(150000);
    expect(result.existingVirtualAccount).toEqual({
      account_name: 'Ogabassey / Ada',
      account_number: '9988776655',
      bank_name: 'Wema Bank',
    });
    expect(result.notificationCtx.immediateEmail.documentKind).toBe(
      'payment_request'
    );
    expect(result.notificationCtx.emailData.paymentLink).toContain('trk-100');
    expect(result.notificationCtx.shippingAddress).toEqual({
      address: '12 Adeola Odeku',
      city: 'Lagos',
      state: 'LA',
      country: undefined,
      countryCode: 'NG',
      postalCode: undefined,
    });
  });

  it('ignores expired payment accounts when resolving reusable DVA', () => {
    const expired = new Date(Date.now() - 86_400_000).toISOString();
    expect(
      toReceiptVirtualAccount(
        [
          {
            account_number: '1122334455',
            account_name: 'Expired',
            bank_name: 'Wema Bank',
            provider: 'paystack',
            expires_at: expired,
          },
        ],
        'Ada'
      )
    ).toBeNull();
  });
});
