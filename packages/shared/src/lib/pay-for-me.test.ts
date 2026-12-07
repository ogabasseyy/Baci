import { describe, expect, it } from 'vitest';
import {
  buildPayForMePath,
  buildPayForMeShareMessage,
  buildPayForMeUrl,
  buildPayForMeWhatsAppUrl,
  formatPayForMeRequesterDisplayName,
  isKorapaySupportedCurrency,
  isReservedPlatformStorefrontHost,
  isValidOptionalPayerEmail,
  isValidPayForMeToken,
} from './pay-for-me';

const SAMPLE_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('pay-for-me shared helpers', () => {
  it('validates opaque Pay for Me tokens', () => {
    expect(isValidPayForMeToken(SAMPLE_TOKEN)).toBe(true);
    expect(isValidPayForMeToken('short')).toBe(false);
    expect(isValidPayForMeToken('bad token with spaces 123456789012')).toBe(
      false
    );
    expect(isValidPayForMeToken(null)).toBe(false);
  });

  it('validates optional payer email without blocking blank values', () => {
    expect(isValidOptionalPayerEmail('')).toBe(true);
    expect(isValidOptionalPayerEmail('   ')).toBe(true);
    expect(isValidOptionalPayerEmail(undefined)).toBe(true);
    expect(isValidOptionalPayerEmail('friend@example.com')).toBe(true);
    expect(isValidOptionalPayerEmail('not-an-email')).toBe(false);
  });

  it('formats requester display names without leaking emails or phone numbers', () => {
    expect(formatPayForMeRequesterDisplayName('Bassey Okon')).toBe('Bassey O.');
    expect(formatPayForMeRequesterDisplayName('Ada')).toBe('Ada');
    expect(formatPayForMeRequesterDisplayName('secret@example.com')).toBe(
      'Someone'
    );
    expect(formatPayForMeRequesterDisplayName('08012345678')).toBe('Someone');
    expect(formatPayForMeRequesterDisplayName('+234 801 234 5678')).toBe(
      'Someone'
    );
    expect(formatPayForMeRequesterDisplayName('Ada 08012345678')).toBe(
      'Someone'
    );
    expect(formatPayForMeRequesterDisplayName('')).toBe('Someone');
  });

  it('builds canonical Pay for Me paths and URLs', () => {
    expect(buildPayForMePath(SAMPLE_TOKEN)).toBe(`/pay-for-me/${SAMPLE_TOKEN}`);
    expect(buildPayForMePath(SAMPLE_TOKEN, '/ogabassey')).toBe(
      `/ogabassey/pay-for-me/${SAMPLE_TOKEN}`
    );
    expect(
      buildPayForMeUrl({
        token: SAMPLE_TOKEN,
        origin: 'https://ogabassey.com',
        basePath: '',
      })
    ).toBe(`https://ogabassey.com/pay-for-me/${SAMPLE_TOKEN}`);
    expect(
      buildPayForMeUrl({
        token: SAMPLE_TOKEN,
        customDomain: 'ogabassey.com',
        merchantSlug: 'ogabassey',
      })
    ).toBe(`https://ogabassey.com/pay-for-me/${SAMPLE_TOKEN}`);
    expect(
      buildPayForMeUrl({
        token: SAMPLE_TOKEN,
        merchantSlug: 'ogabassey',
      })
    ).toBe(`https://ogabassey.usebaci.com/pay-for-me/${SAMPLE_TOKEN}`);
  });

  it('builds PII-safe share messages and WhatsApp URLs', () => {
    const message = buildPayForMeShareMessage({
      amountText: '₦125,000',
      linkUrl: `https://ogabassey.com/pay-for-me/${SAMPLE_TOKEN}`,
      note: 'Happy birthday gift',
      payerName: 'Tunde',
      requesterName: 'Bassey Okon',
      storeName: 'Ogabassey',
    });
    expect(message).toContain('Hi Tunde');
    expect(message).toContain('Bassey O.');
    expect(message).toContain('₦125,000');
    expect(message).toContain('Happy birthday gift');
    expect(message).toContain('pay in full or in installments');
    expect(buildPayForMeWhatsAppUrl(message)).toMatch(
      /^https:\/\/wa\.me\/\?text=/
    );
  });

  it('validates Korapay currency support and excludes platform API hosts from custom domains', () => {
    expect(isKorapaySupportedCurrency('NGN')).toBe(true);
    expect(isKorapaySupportedCurrency('kes')).toBe(true);
    expect(isKorapaySupportedCurrency('GHS')).toBe(true);
    expect(isKorapaySupportedCurrency('USD')).toBe(false);
    expect(isKorapaySupportedCurrency('EUR')).toBe(false);
    expect(isKorapaySupportedCurrency('')).toBe(false);

    expect(isReservedPlatformStorefrontHost('api.usebaci.com')).toBe(true);
    expect(isReservedPlatformStorefrontHost('www.usebaci.com')).toBe(true);
    expect(isReservedPlatformStorefrontHost('ogabassey.usebaci.com')).toBe(
      true
    );
    expect(isReservedPlatformStorefrontHost('localhost:3000')).toBe(true);
    expect(isReservedPlatformStorefrontHost('preview.vercel.app')).toBe(true);
    expect(isReservedPlatformStorefrontHost('ogabassey.com')).toBe(false);
  });
});
