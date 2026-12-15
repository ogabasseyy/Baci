import { describe, expect, it } from 'vitest';
import {
  getAssuranceExpiringDaysRemaining,
  isMyCoverHost,
  isTerminalClaimStatusToken,
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
  resolveAssuranceMyCoverProductId,
  TERMINAL_CLAIM_STATUSES,
} from './index';

describe('isTerminalClaimStatusToken', () => {
  it('treats documented terminal statuses as terminal (case-insensitive)', () => {
    for (const status of TERMINAL_CLAIM_STATUSES) {
      expect(isTerminalClaimStatusToken(status.toUpperCase())).toBe(true);
    }
  });

  it('is non-terminal for in-progress / empty statuses', () => {
    expect(isTerminalClaimStatusToken('offer_sent')).toBe(false);
    expect(isTerminalClaimStatusToken('pending')).toBe(false);
    expect(isTerminalClaimStatusToken('  ')).toBe(false);
    expect(isTerminalClaimStatusToken(null)).toBe(false);
    expect(isTerminalClaimStatusToken(undefined)).toBe(false);
  });
});

describe('isMyCoverHost', () => {
  it('matches the apex and subdomains only', () => {
    expect(isMyCoverHost('mycover.ai')).toBe(true);
    expect(isMyCoverHost('staging.mycover.ai')).toBe(true);
    expect(isMyCoverHost('evil-mycover.ai')).toBe(false);
    expect(isMyCoverHost('mycover.ai.evil.com')).toBe(false);
  });
});

describe('normalizeInsuranceFlowUrl', () => {
  it('accepts HTTPS MyCover links', () => {
    expect(
      normalizeInsuranceFlowUrl('https://mycover.ai/purchase?q=claim')
    ).toBe('https://mycover.ai/purchase?q=claim');
  });

  it('rejects non-HTTPS, foreign hosts, and malformed/empty input', () => {
    expect(normalizeInsuranceFlowUrl('http://mycover.ai/x')).toBeNull();
    expect(normalizeInsuranceFlowUrl('https://evil.com/x')).toBeNull();
    expect(normalizeInsuranceFlowUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeInsuranceFlowUrl('not-a-url')).toBeNull();
    expect(normalizeInsuranceFlowUrl(null)).toBeNull();
    expect(normalizeInsuranceFlowUrl('  ')).toBeNull();
  });
});

describe('normalizeInsuranceCertificateUrl', () => {
  it('accepts MyCover hosts and the S3 certificate bucket', () => {
    expect(
      normalizeInsuranceCertificateUrl('https://mycover.ai/cert.pdf')
    ).toBe('https://mycover.ai/cert.pdf');
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/mycover/cert.pdf'
      )
    ).toBe('https://s3.eu-west-2.amazonaws.com/mycover/cert.pdf');
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/staging.mycover/cert.pdf'
      )
    ).toBe('https://s3.eu-west-2.amazonaws.com/staging.mycover/cert.pdf');
    // MyCover's documented path-style certificate buckets use the `.ai` name.
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/staging.mycover.ai/cert.pdf'
      )
    ).toBe('https://s3.eu-west-2.amazonaws.com/staging.mycover.ai/cert.pdf');
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/covergenius/production/cert.pdf'
      )
    ).toBe(
      'https://s3.eu-west-2.amazonaws.com/covergenius/production/cert.pdf'
    );
  });

  it('rejects other S3 buckets and foreign hosts', () => {
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/evil/cert.pdf'
      )
    ).toBeNull();
    expect(
      normalizeInsuranceCertificateUrl('https://evil.com/cert.pdf')
    ).toBeNull();
  });

  it('rejects buckets that only prefix an allowed name (mycover.evil)', () => {
    // Exact-match only: an attacker-registered `mycover.evil` bucket must not
    // pass via a startsWith('mycover.') shortcut.
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/mycover.evil/cert.pdf'
      )
    ).toBeNull();
    expect(
      normalizeInsuranceCertificateUrl(
        'https://s3.eu-west-2.amazonaws.com/mycover-evil/cert.pdf'
      )
    ).toBeNull();
  });
});

describe('resolveAssuranceMyCoverProductId', () => {
  const gadgetProductId = 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc';
  const laptopProductId = '5776bfc5-a387-4980-8ca4-708c0f083314';

  it('uses Gadget Cover V2 for phones, tablets, and laptops valued at >= NGN 100,000', () => {
    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: false,
        insuredValue: 250_000,
        gadgetProductId,
        laptopProductId,
      })
    ).toBe(gadgetProductId);
    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: true,
        insuredValue: 500_000,
        gadgetProductId,
        laptopProductId,
      })
    ).toBe(gadgetProductId);
  });

  it('falls back to Laptop Insurance (Basic) only for sub-NGN 100,000 laptops', () => {
    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: true,
        insuredValue: 80_000,
        gadgetProductId,
        laptopProductId,
      })
    ).toBe(laptopProductId);
  });
});

describe('getAssuranceExpiringDaysRemaining', () => {
  const fixedNow = new Date('2026-12-07T00:00:00.000Z');

  it('returns remaining days inside the 30-day window and null outside or expired', () => {
    expect(
      getAssuranceExpiringDaysRemaining(
        '2026-12-17T00:00:00.000Z',
        30,
        fixedNow
      )
    ).toBe(10);
    expect(
      getAssuranceExpiringDaysRemaining(
        '2026-12-06T00:00:00.000Z',
        30,
        fixedNow
      )
    ).toBeNull();
    expect(
      getAssuranceExpiringDaysRemaining(
        '2027-02-01T00:00:00.000Z',
        30,
        fixedNow
      )
    ).toBeNull();
  });
});
