import { describe, expect, it } from 'vitest';
import baseline from '@/app/api/partners/v1/catalog/ogabassey-listing-bindings.json';
import { crossRemListingBindingsSchema } from './crossrem-listing-binding';

describe('CrossRem listing bindings', () => {
  it('accepts the checked-in baseline', () => {
    const parsed = crossRemListingBindingsSchema.parse(baseline);
    expect(parsed).toEqual(baseline);
  });

  it('limits catalog listing IDs to the trimmed quote input length', () => {
    const valid = 'x'.repeat(128);
    const parse = (listingId: string) =>
      crossRemListingBindingsSchema.safeParse([{ ...baseline[0], listingId }]);
    expect(parse(` ${valid} `).success).toBe(true);
    expect(parse(`${valid}x`).success).toBe(false);
  });

  it('rejects inconsistent condition fallbacks and ambiguous sellable identifiers', () => {
    const valid = baseline[0];
    for (const patch of [
      { condition: 'unknown' },
      { condition: 'used', assumeNewWhenMissing: true },
      { variantId: valid.productId, offerId: valid.productId },
    ]) {
      expect(
        crossRemListingBindingsSchema.safeParse([{ ...valid, ...patch }])
          .success
      ).toBe(false);
    }
  });
});
