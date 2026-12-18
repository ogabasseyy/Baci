import { describe, expect, it } from 'vitest';
import { resolveGoogleRegionalShippingSubdivisionSuffixes } from './google-regional-shipping-subdivisions';

describe('resolveGoogleRegionalShippingSubdivisionSuffixes', () => {
  it('returns canonical ISO 3166-2 region suffixes for US, AU, and JP', () => {
    const us = resolveGoogleRegionalShippingSubdivisionSuffixes('US');
    expect(us).toHaveLength(51);
    expect(us).toContain('CA');
    expect(us).toContain('DC');
    expect(us).toContain('NY');

    const au = resolveGoogleRegionalShippingSubdivisionSuffixes('AU');
    expect(au).toEqual(['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']);

    const jp = resolveGoogleRegionalShippingSubdivisionSuffixes('JP');
    expect(jp).toHaveLength(47);
    expect(jp?.[0]).toBe('01');
    expect(jp?.[46]).toBe('47');
  });

  it('includes explicitly configured US territories and rejects unknown region codes or unsupported countries', () => {
    const usWithPr = resolveGoogleRegionalShippingSubdivisionSuffixes('US', [
      'CA',
      'PR',
    ]);
    expect(usWithPr).toHaveLength(52);
    expect(usWithPr).toContain('PR');

    expect(
      resolveGoogleRegionalShippingSubdivisionSuffixes('US', ['INVALID'])
    ).toBeNull();
    expect(resolveGoogleRegionalShippingSubdivisionSuffixes('NG')).toBeNull();
  });
});
