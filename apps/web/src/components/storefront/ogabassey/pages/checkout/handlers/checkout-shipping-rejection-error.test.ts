import { describe, expect, it } from 'vitest';
import {
  CheckoutShippingRejectionError,
  isCheckoutShippingRejectionError,
} from './checkout-shipping-rejection-error';

describe('CheckoutShippingRejectionError', () => {
  it('constructs an Error instance with the expected name and optional rejectionCode', () => {
    const withCode = new CheckoutShippingRejectionError(
      'Quote expired',
      'INTERNATIONAL_QUOTE_EXPIRED'
    );
    expect(withCode).toBeInstanceOf(Error);
    expect(withCode).toBeInstanceOf(CheckoutShippingRejectionError);
    expect(withCode.name).toBe('CheckoutShippingRejectionError');
    expect(withCode.message).toBe('Quote expired');
    expect(withCode.rejectionCode).toBe('INTERNATIONAL_QUOTE_EXPIRED');

    const withoutCode = new CheckoutShippingRejectionError('Quote mismatch');
    expect(withoutCode.rejectionCode).toBeUndefined();
  });

  it('recognizes instances directly and by name fallback', () => {
    expect(
      isCheckoutShippingRejectionError(
        new CheckoutShippingRejectionError('Rejected', 'QUOTE_MISMATCH')
      )
    ).toBe(true);

    const crossRealmError = new Error('Cross-realm rejection');
    crossRealmError.name = 'CheckoutShippingRejectionError';
    expect(isCheckoutShippingRejectionError(crossRealmError)).toBe(true);
  });

  it('rejects unrelated errors and non-error values', () => {
    expect(isCheckoutShippingRejectionError(new Error('Other'))).toBe(false);
    expect(isCheckoutShippingRejectionError(new TypeError('Invalid'))).toBe(
      false
    );
    expect(
      isCheckoutShippingRejectionError({
        name: 'CheckoutShippingRejectionError',
        message: 'Plain object',
      })
    ).toBe(false);
    expect(isCheckoutShippingRejectionError(null)).toBe(false);
    expect(isCheckoutShippingRejectionError(undefined)).toBe(false);
    expect(
      isCheckoutShippingRejectionError('CheckoutShippingRejectionError')
    ).toBe(false);
  });
});
