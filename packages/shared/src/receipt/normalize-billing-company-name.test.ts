import { describe, expect, it } from 'vitest';
import { normalizeBillingCompanyName } from './normalize-billing-company-name';

describe('normalizeBillingCompanyName', () => {
  it('returns null for blank or missing values', () => {
    expect(normalizeBillingCompanyName(null)).toBeNull();
    expect(normalizeBillingCompanyName(undefined)).toBeNull();
    expect(normalizeBillingCompanyName('   ')).toBeNull();
  });

  it('trims outer whitespace and collapses internal spaces', () => {
    expect(normalizeBillingCompanyName('  Access   Bank   Limited  ')).toBe(
      'Access Bank Limited'
    );
  });
});
