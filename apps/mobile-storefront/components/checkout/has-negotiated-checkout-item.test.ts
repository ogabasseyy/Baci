import { describe, expect, it } from '@jest/globals';
import { hasNegotiatedCheckoutItem } from './has-negotiated-checkout-item';

describe('hasNegotiatedCheckoutItem', () => {
  it('detects accepted shared-cart items even when price equals negotiatedPrice', () => {
    expect(
      hasNegotiatedCheckoutItem([
        {
          price: 85_000,
          negotiatedPrice: 85_000,
          negotiationStatus: 'accepted',
        },
      ])
    ).toBe(true);
  });

  it('detects legacy negotiated items with a discounted negotiatedPrice', () => {
    expect(
      hasNegotiatedCheckoutItem([
        {
          price: 100_000,
          negotiatedPrice: 85_000,
        },
      ])
    ).toBe(true);
  });

  it('ignores pending, rejected, and non-negotiated items', () => {
    expect(
      hasNegotiatedCheckoutItem([
        {
          price: 100_000,
          negotiatedPrice: 85_000,
          negotiationStatus: 'pending',
        },
        {
          price: 100_000,
          negotiatedPrice: 85_000,
          negotiationStatus: 'rejected',
        },
        {
          price: 100_000,
          negotiatedPrice: undefined,
          negotiationStatus: 'none',
        },
      ])
    ).toBe(false);
  });
});
