import { describe, expect, it, vi } from 'vitest';
import { formatNegotiationPrice } from './format-negotiation-price';

describe('formatNegotiationPrice', () => {
  it('preserves cents and keeps whole amounts compact', () => {
    expect(formatNegotiationPrice(6000.5, 'USD')).toBe('$6,000.50');
    expect(formatNegotiationPrice(6000, 'USD')).toBe('$6,000');
  });

  it('keeps the currency and amount if the runtime rejects the currency', () => {
    const formatter = vi
      .spyOn(Intl, 'NumberFormat')
      .mockImplementationOnce(function unavailableCurrency() {
        throw new RangeError('Currency unavailable');
      });
    try {
      expect(formatNegotiationPrice(6000.5, 'ZZZ')).toBe('ZZZ 6000.50');
    } finally {
      formatter.mockRestore();
    }
  });
});
