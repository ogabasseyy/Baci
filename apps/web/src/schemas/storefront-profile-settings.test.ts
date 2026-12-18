import { describe, expect, it } from 'vitest';
import {
  registeredAddressFormSchema,
  siteTaglineFormSchema,
  siteTitleFormSchema,
  socialMediaTwitterFormSchema,
} from './storefront-profile-settings';

describe('storefront-profile-settings schemas', () => {
  it('defaults registeredAddressFormSchema fields to empty strings when omitted', () => {
    expect(registeredAddressFormSchema.parse(undefined)).toEqual({
      street: '',
      city: '',
      state: '',
      postal_code: '',
      country: '',
    });

    expect(registeredAddressFormSchema.parse({})).toEqual({
      street: '',
      city: '',
      state: '',
      postal_code: '',
      country: '',
    });
  });

  it('trims and sanitizes valid registered address values', () => {
    expect(
      registeredAddressFormSchema.parse({
        street: '  <b>12 Broad Street</b>  ',
        city: '  Lagos  ',
        state: '  Lagos State  ',
        postal_code: '  101233  ',
        country: '  Nigeria  ',
      })
    ).toEqual({
      street: '12 Broad Street',
      city: 'Lagos',
      state: 'Lagos State',
      postal_code: '101233',
      country: 'Nigeria',
    });
  });

  it('enforces max length limits on every registered address field', () => {
    const fieldLimits = [
      ['street', 255],
      ['city', 255],
      ['state', 255],
      ['postal_code', 32],
      ['country', 100],
    ] as const;

    for (const [field, max] of fieldLimits) {
      expect(
        registeredAddressFormSchema.safeParse({ [field]: 'a'.repeat(max) })
          .success
      ).toBe(true);
      expect(
        registeredAddressFormSchema.safeParse({ [field]: 'a'.repeat(max + 1) })
          .success
      ).toBe(false);
    }
  });

  it('trims, sanitizes, defaults, and bounds storefront title, tagline, and X handle schemas', () => {
    expect(siteTitleFormSchema.parse(undefined)).toBe('');
    expect(siteTaglineFormSchema.parse(undefined)).toBe('');
    expect(socialMediaTwitterFormSchema.parse(undefined)).toBe('');

    expect(siteTitleFormSchema.parse('  <i>Ada Tech</i>  ')).toBe('Ada Tech');
    expect(siteTitleFormSchema.safeParse('a'.repeat(60)).success).toBe(true);
    expect(siteTitleFormSchema.safeParse('a'.repeat(61)).success).toBe(false);

    expect(siteTaglineFormSchema.parse('  Phones, Laptops & Repairs  ')).toBe(
      'Phones, Laptops & Repairs'
    );
    expect(siteTaglineFormSchema.safeParse('a'.repeat(90)).success).toBe(true);
    expect(siteTaglineFormSchema.safeParse('a'.repeat(91)).success).toBe(false);

    expect(socialMediaTwitterFormSchema.parse('  @adatech  ')).toBe('@adatech');
    expect(
      socialMediaTwitterFormSchema.safeParse('a'.repeat(255)).success
    ).toBe(true);
    expect(
      socialMediaTwitterFormSchema.safeParse('a'.repeat(256)).success
    ).toBe(false);
  });
});
