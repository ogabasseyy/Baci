import { describe, expect, it } from 'vitest';
import {
  certifyUnboundPaystackCustomerFee,
  readPaystackCheckoutCustomerFeeMinor,
  readVerifiedPaystackCustomerFeeMinor,
} from './paystack-checkout-customer-fee';

const certificate = {
  fees: 17_767,
  amount: 517_767,
  requested_amount: 500_000,
  baci_paystack_checkout_customer_fee_minor: 17_767,
};

const unboundReceipt = {
  status: 'success',
  reference: 'BAC-DSZWX09QSUY3',
  currency: 'ngn',
  channel: 'bank_transfer',
  amount: 28_880_478,
  requested_amount: 28_680_478,
  fees: 200_000,
  subaccount: { subaccount_code: 'ACCT_store' },
  fees_split: {
    paystack: 200_000,
    integration: 0,
    subaccount: 28_680_478,
  },
};

describe('readPaystackCheckoutCustomerFeeMinor', () => {
  it('returns the fee only when the certified marker and provider amounts agree', () => {
    expect(readPaystackCheckoutCustomerFeeMinor(certificate)).toBe(17_767);
    expect(
      readPaystackCheckoutCustomerFeeMinor({
        fees: certificate.fees,
        amount: certificate.amount,
        requested_amount: certificate.requested_amount,
      })
    ).toBe(0);
  });

  it.each([
    { ...certificate, fees: certificate.fees + 1 },
    { ...certificate, amount: certificate.amount + 1 },
    { ...certificate, requested_amount: 0 },
    { ...certificate, requested_amount: '500000' },
    { ...certificate, amount: Number.MAX_SAFE_INTEGER + 1 },
    { ...certificate, baci_paystack_checkout_customer_fee_minor: Number.NaN },
  ])('returns zero for a mismatching or unsafe certificate (%j)', (response) => {
    expect(readPaystackCheckoutCustomerFeeMinor(response)).toBe(0);
  });
});

describe('readVerifiedPaystackCustomerFeeMinor & certifyUnboundPaystackCustomerFee', () => {
  it('verifies unbound receipts across card, bank_transfer, and integration shapes', () => {
    expect(
      readVerifiedPaystackCustomerFeeMinor(unboundReceipt, 'BAC-DSZWX09QSUY3')
    ).toBe(200_000);
    expect(
      readVerifiedPaystackCustomerFeeMinor({
        ...unboundReceipt,
        channel: 'ussd',
        subaccount: {},
        fees_split: null,
      })
    ).toBe(200_000);
    expect(
      readVerifiedPaystackCustomerFeeMinor({
        ...unboundReceipt,
        subaccount: null,
        fees_split: {
          subaccount: 0,
          integration: 28_680_478,
          paystack: 200_000,
        },
      })
    ).toBe(200_000);
  });

  it.each([
    { ...unboundReceipt, status: 'abandoned' },
    { ...unboundReceipt, reference: 'OTHER-REF' },
    { ...unboundReceipt, currency: 'USD' },
    { ...unboundReceipt, amount: '28880478' },
    { ...unboundReceipt, requested_amount: 0, amount: 200_000 },
    { ...unboundReceipt, fees: 0, amount: 28_680_478 },
    { ...unboundReceipt, fees: 200_001 },
    {
      ...unboundReceipt,
      subaccount: { subaccount_code: 'ACCT_store' },
      fees_split: null,
    },
    {
      ...unboundReceipt,
      fees_split: {
        paystack: 100_000,
        integration: 100_000,
        subaccount: 28_680_478,
      },
    },
    {
      ...unboundReceipt,
      fees_split: {
        paystack: 300_000,
        integration: 0,
        subaccount: 28_580_478,
      },
    },
    {
      ...unboundReceipt,
      subaccount: null,
      fees_split: { subaccount: 1, integration: 28_680_477, paystack: 200_000 },
    },
    {
      ...unboundReceipt,
      subaccount: null,
      fees_split: { subaccount: 0, integration: 28_580_478, paystack: 300_000 },
    },
    {
      ...unboundReceipt,
      subaccount: null,
      fees_split: { subaccount: 0, integration: 28_880_478, paystack: 0 },
    },
    {
      ...unboundReceipt,
      subaccount: null,
      fees_split: undefined,
    },
    {
      ...unboundReceipt,
      subaccount: {},
      fees_split: undefined,
    },
    {
      ...unboundReceipt,
      fees_split: { paystack: 200_000, integration: 0, subaccount: 28_680_478 },
      subaccount: undefined,
    },
  ])('fails closed when unbound fee or split invariants fail (%j)', (payload) => {
    const clean = { ...payload } as Record<string, unknown>;
    if (clean.subaccount === undefined) {
      delete clean.subaccount;
    }
    if (clean.fees_split === undefined) {
      delete clean.fees_split;
    }
    expect(
      readVerifiedPaystackCustomerFeeMinor(clean, 'BAC-DSZWX09QSUY3')
    ).toBe(0);
  });

  it('strips spoofed markers on failure and sets certified marker on valid receipts', () => {
    const spoofed: Record<string, unknown> = {
      ...unboundReceipt,
      status: 'failed',
      baci_paystack_checkout_customer_fee_minor: 200_000,
    };
    expect(certifyUnboundPaystackCustomerFee(spoofed, 'BAC-DSZWX09QSUY3')).toBe(
      0
    );
    expect('baci_paystack_checkout_customer_fee_minor' in spoofed).toBe(false);

    const valid: Record<string, unknown> = {
      ...unboundReceipt,
      baci_paystack_checkout_customer_fee_minor: 999,
    };
    expect(certifyUnboundPaystackCustomerFee(valid, 'BAC-DSZWX09QSUY3')).toBe(
      200_000
    );
    expect(valid.baci_paystack_checkout_customer_fee_minor).toBe(200_000);
    expect(readPaystackCheckoutCustomerFeeMinor(valid)).toBe(200_000);
  });
});
