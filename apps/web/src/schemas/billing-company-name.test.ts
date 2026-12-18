import { describe, expect, it } from 'vitest';
import { billingCompanyNameSchema } from './billing-company-name';

describe('billingCompanyNameSchema', () => {
  it('trims valid company names and collapses blank strings to null', () => {
    expect(billingCompanyNameSchema.parse('  Access Bank Plc  ')).toBe(
      'Access Bank Plc'
    );
    expect(billingCompanyNameSchema.parse('   ')).toBeNull();
    expect(billingCompanyNameSchema.parse(null)).toBeNull();
    expect(billingCompanyNameSchema.parse(undefined)).toBeNull();
  });

  it('rejects company names exceeding 200 characters after trimming', () => {
    const overLimit = 'A'.repeat(201);
    const result = billingCompanyNameSchema.safeParse(overLimit);
    expect(result.success).toBe(false);
  });

  it('accepts exactly 200 characters', () => {
    const exactLimit = 'A'.repeat(200);
    expect(billingCompanyNameSchema.parse(exactLimit)).toBe(exactLimit);
  });
});
