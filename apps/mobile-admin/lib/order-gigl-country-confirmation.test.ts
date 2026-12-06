import { describe, expect, it } from 'vitest';
import {
  hasConflictingOrderGiglCountry,
  needsOrderGiglCountryConfirmation,
} from './order-gigl-country-confirmation';

describe('order-gigl-country-confirmation', () => {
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

  it('requires confirmation for conflicting pairs and countryless non-Nigerian states', () => {
    expect(
      needsOrderGiglCountryConfirmation({
        country: 'Nigeria',
        countryCode: 'GB',
        state: 'London',
      })
    ).toBe(true);
    expect(
      needsOrderGiglCountryConfirmation({
        state: 'California',
      })
    ).toBe(true);
    expect(
      needsOrderGiglCountryConfirmation({
        state: 'Lagos',
      })
    ).toBe(false);
  });

  it('ignores malformed non-string country and state runtime fields without throwing', () => {
    expect(
      needsOrderGiglCountryConfirmation({
        country: 44,
        countryCode: { code: 'GB' },
        state: { name: 'Lagos' },
      } as never)
    ).toBe(false);
  });
});
