import { describe, expect, it } from 'vitest';
import { getOrderGiglCountryError } from './order-gigl-country-confirmation';

const EXPECTED_ERROR =
  'Select a shipping country or pick a place with a country to get a quote.';

describe('getOrderGiglCountryError', () => {
  it('returns the confirmation error for conflicting country pairs or countryless non-Nigerian states', () => {
    expect(
      getOrderGiglCountryError({
        country: 'Nigeria',
        countryCode: 'GB',
        state: 'London',
      })
    ).toBe(EXPECTED_ERROR);
    expect(
      getOrderGiglCountryError({
        state: 'California',
      })
    ).toBe(EXPECTED_ERROR);
    expect(getOrderGiglCountryError({ state: 'Lagos' }, true)).toBe(
      EXPECTED_ERROR
    );
    expect(
      getOrderGiglCountryError({
        state: 'Lagos',
      })
    ).toBeNull();
  });

  it('ignores malformed non-string country and state runtime fields without throwing', () => {
    expect(
      getOrderGiglCountryError({
        country: 44,
        countryCode: { code: 'GB' },
        state: { name: 'Lagos' },
      } as never)
    ).toBeNull();
  });
});
