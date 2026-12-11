import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE,
  resolveNonNegotiablePriceMessage,
} from './negotiation-copy';

describe('resolveNonNegotiablePriceMessage', () => {
  it('returns the trimmed merchant override when present', () => {
    expect(
      resolveNonNegotiablePriceMessage('  Prices are fixed in-store.  ')
    ).toBe('Prices are fixed in-store.');
  });

  it('falls back to the neutral default copy when unset or whitespace-only', () => {
    expect(resolveNonNegotiablePriceMessage(undefined)).toBe(
      DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE
    );
    expect(resolveNonNegotiablePriceMessage(null)).toBe(
      DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE
    );
    expect(resolveNonNegotiablePriceMessage('   ')).toBe(
      DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE
    );
  });
});
