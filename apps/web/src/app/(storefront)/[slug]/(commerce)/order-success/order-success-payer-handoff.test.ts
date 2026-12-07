import { describe, expect, it } from 'vitest';
import type { StorefrontOrderData } from './fetch-storefront-order';
import { buildPayerHandoff } from './order-success-payer-handoff';

function baseOrder(): StorefrontOrderData {
  return {
    id: 'order-1',
    order_number: 'BAC-001',
    total: 5000,
    amount_paid: 2000,
    payment_status: 'pending',
    payment_method: 'payforme',
    shipping_status: 'pending',
    currency: 'NGN',
    virtual_account: {
      bank_name: 'Paystack',
      account_name: 'BACI Test',
      account_number: '0123456789',
    },
  } as never;
}

describe('buildPayerHandoff', () => {
  it('builds copyable instructions for an unpaid payforme order', () => {
    const handoff = buildPayerHandoff({
      merchantCountry: 'NG',
      order: baseOrder(),
      payerNameParam: 'Zain',
      type: 'payforme',
    });

    expect(handoff.isPayForMeUnpaid).toBe(true);
    expect(handoff.payerOutstandingBalance).toBe(3000);
    expect(handoff.payerName).toBe('Zain');
    expect(handoff.payerDetailsText).toContain('BAC-001');
    expect(handoff.payerTransferAccount?.account_number).toBe('0123456789');
  });

  it('suppresses the handoff for terminal or paid orders', () => {
    expect(
      buildPayerHandoff({
        order: { ...baseOrder(), payment_status: 'paid', amount_paid: 5000 },
        payerNameParam: null,
        type: 'payforme',
      }).isPayForMeUnpaid
    ).toBe(false);
    expect(
      buildPayerHandoff({
        order: { ...baseOrder(), payment_status: 'cancelled' },
        payerNameParam: null,
        type: 'payforme',
      }).isPayForMeUnpaid
    ).toBe(false);
    expect(
      buildPayerHandoff({
        order: baseOrder(),
        payerNameParam: null,
        type: 'standard',
      }).isPayForMeUnpaid
    ).toBe(false);
  });

  it('treats both cancellation spellings as terminal for shipping', () => {
    for (const shipping_status of ['cancelled', 'canceled']) {
      expect(
        buildPayerHandoff({
          order: { ...baseOrder(), shipping_status },
          payerNameParam: null,
          type: 'payforme',
        }).isPayForMeUnpaid
      ).toBe(false);
    }
  });

  it('ignores a caller-supplied payforme type on other methods', () => {
    expect(
      buildPayerHandoff({
        order: { ...baseOrder(), payment_method: 'invoice' },
        payerNameParam: 'Zain',
        type: 'payforme',
      }).isPayForMeUnpaid
    ).toBe(false);
    expect(
      buildPayerHandoff({
        order: { ...baseOrder(), payment_method: undefined },
        payerNameParam: 'Zain',
        type: 'payforme',
      }).isPayForMeUnpaid
    ).toBe(false);
  });

  it('keeps foreign-currency amounts off the naira DVA', () => {
    const handoff = buildPayerHandoff({
      order: { ...baseOrder(), currency: 'USD' },
      payerNameParam: null,
      type: 'payforme',
    });

    expect(handoff.isPayForMeUnpaid).toBe(true);
    expect(handoff.payerTransferAccount).toBeNull();
  });

  it('never falls back to an untrusted URL payForMeTokenParam when order.pay_for_me_token is absent', () => {
    const handoff = buildPayerHandoff({
      order: { ...baseOrder(), pay_for_me_token: null },
      payForMeTokenParam: 'pfm_0123456789abcdef0123456789abcdef',
      payerNameParam: 'Tunde',
      type: 'payforme',
      origin: 'https://ogabassey.com',
    });

    expect(handoff.payerPaymentUrl).toBeNull();
    expect(handoff.payerWhatsAppUrl).toBeNull();
  });

  it('subtracts wallet and savings ledger store credits from the shareable balance even when amount_paid lags', () => {
    const handoff = buildPayerHandoff({
      merchantCountry: 'NG',
      order: {
        ...baseOrder(),
        total: 50000,
        amount_paid: 0,
        wallet_amount_used: 0,
        wallet_ledger_used: 15000,
        savings_ledger_used: 5000,
        pay_for_me_token: 'pfm_0123456789abcdef0123456789abcdef',
      },
      payerNameParam: 'Tunde',
      type: 'payforme',
      origin: 'https://ogabassey.com',
    });

    expect(handoff.isPayForMeUnpaid).toBe(true);
    expect(handoff.payerOutstandingBalance).toBe(30000);
    expect(handoff.payerPaymentUrl).toBe(
      'https://ogabassey.com/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
    );
  });

  it('suppresses Pay for Me sharing once an installment rail claims the order or bnpl_pending is active', () => {
    const token = 'pfm_0123456789abcdef0123456789abcdef';
    for (const override of [
      { payment_method: 'oxygen', payment_status: 'unpaid' },
      { payment_method: 'credit_direct', payment_status: 'bnpl_pending' },
      { payment_method: 'payforme', payment_status: 'bnpl_pending' },
      { payment_method: 'payforme', payment_status: 'bnpl_approved' },
    ]) {
      const handoff = buildPayerHandoff({
        order: { ...baseOrder(), ...override, pay_for_me_token: token },
        payerNameParam: 'Tunde',
        type: 'payforme',
        origin: 'https://ogabassey.com',
      });
      expect(handoff.isPayForMeUnpaid).toBe(false);
      expect(handoff.payerPaymentUrl).toBeNull();
    }
  });
});
