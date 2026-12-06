import { describe, expect, it } from 'vitest';
import { hasConflictingOrderGiglCountry } from './has-conflicting-order-gigl-country';

describe('hasConflictingOrderGiglCountry', () => {
  it('flags mismatched domestic/foreign country and countryCode pairs', () => {
    expect(
      hasConflictingOrderGiglCountry({
        country: 'Nigeria',
        countryCode: 'GB',
      })
    ).toBe(true);
    expect(
      hasConflictingOrderGiglCountry({
        country: 'United Kingdom',
        countryCode: 'NG',
      })
    ).toBe(true);
    expect(
      hasConflictingOrderGiglCountry({
        country: 'Canada',
        countryCode: 'US',
      })
    ).toBe(true);
  });

  it('accepts consistent country names, ISO codes, and common aliases', () => {
    expect(
      hasConflictingOrderGiglCountry({
        country: 'Nigeria',
        countryCode: 'NG',
      })
    ).toBe(false);
    expect(
      hasConflictingOrderGiglCountry({
        country: 'United Kingdom',
        countryCode: 'UK',
      })
    ).toBe(false);
    expect(
      hasConflictingOrderGiglCountry({
        country: 'USA',
        countryCode: 'US',
      })
    ).toBe(false);
    expect(
      hasConflictingOrderGiglCountry({
        country: 'Nigeria',
      })
    ).toBe(false);
  });

  it('ignores non-string runtime fields cleanly', () => {
    expect(
      hasConflictingOrderGiglCountry({
        country: 44,
        countryCode: { code: 'GB' },
      } as never)
    ).toBe(false);
  });
});
