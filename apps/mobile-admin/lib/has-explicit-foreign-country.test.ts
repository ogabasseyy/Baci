import { describe, expect, it } from 'vitest';
import { hasExplicitForeignCountry } from './has-explicit-foreign-country';

describe('hasExplicitForeignCountry', () => {
  it('returns true only when country metadata explicitly names a non-Nigerian country', () => {
    expect(hasExplicitForeignCountry({ countryCode: 'GB' })).toBe(true);
    expect(hasExplicitForeignCountry({ country_code: 'us' })).toBe(true);
    expect(hasExplicitForeignCountry({ country: 'Ghana' })).toBe(true);
  });

  it('ignores Nigerian codes/names, blank values, and non-object inputs', () => {
    expect(hasExplicitForeignCountry(null)).toBe(false);
    expect(hasExplicitForeignCountry([])).toBe(false);
    expect(
      hasExplicitForeignCountry({ country: 'Nigeria', countryCode: 'NG' })
    ).toBe(false);
    expect(hasExplicitForeignCountry({ country_code: 'nga' })).toBe(false);
    expect(hasExplicitForeignCountry({ country: '  ' })).toBe(false);
  });
});
