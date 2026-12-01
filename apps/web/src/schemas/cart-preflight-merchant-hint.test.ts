import { describe, expect, it } from 'vitest';
import { cartPreflightMerchantHintSchema } from './cart-preflight-merchant-hint';

describe('cartPreflightMerchantHintSchema', () => {
  it('trims, lowercases, and accepts valid slugs, reserved-alias slugs, UUIDs, and custom domains', () => {
    expect(cartPreflightMerchantHintSchema.parse('  OgaBassey-Store  ')).toBe(
      'ogabassey-store'
    );
    expect(cartPreflightMerchantHintSchema.parse('staff')).toBe('staff');
    expect(
      cartPreflightMerchantHintSchema.parse(
        '  11111111-1111-4111-8111-111111111111 '
      )
    ).toBe('11111111-1111-4111-8111-111111111111');
    expect(
      cartPreflightMerchantHintSchema.parse('  WWW.OgaBassey.COM.NG  ')
    ).toBe('www.ogabassey.com.ng');
  });

  it('enforces the 63-character DNS label boundary for slug-shaped hints', () => {
    const maxSlug = 'a'.repeat(63);
    expect(cartPreflightMerchantHintSchema.safeParse(maxSlug)).toEqual({
      data: maxSlug,
      success: true,
    });
    expect(
      cartPreflightMerchantHintSchema.safeParse('a'.repeat(64)).success
    ).toBe(false);
  });

  it('enforces the 254-character domain ceiling and rejects empty or malformed values', () => {
    const label60 = 'a'.repeat(60);
    const domain254 = `${label60}.${label60}.${label60}.${'b'.repeat(50)}.${'c'.repeat(17)}.ng`;
    expect(domain254.length).toBe(254);
    expect(cartPreflightMerchantHintSchema.safeParse(domain254)).toEqual({
      data: domain254,
      success: true,
    });

    const domain255 = `${label60}.${label60}.${label60}.${'b'.repeat(50)}.${'c'.repeat(18)}.ng`;
    expect(domain255.length).toBe(255);
    expect(cartPreflightMerchantHintSchema.safeParse(domain255).success).toBe(
      false
    );

    for (const invalid of [
      '',
      '   ',
      '-leading-hyphen',
      'trailing-hyphen-',
      'underscore_slug',
      'bad..domain.com',
      'logo.png',
    ]) {
      expect(cartPreflightMerchantHintSchema.safeParse(invalid).success).toBe(
        false
      );
    }
  });
});
