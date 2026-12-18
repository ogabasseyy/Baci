import { describe, expect, it } from 'vitest';
import {
  bvnVerifySchema,
  cacSearchSchema,
  cacVerifyFormSchema,
} from '@/schemas/verification';

describe('cacSearchSchema', () => {
  it('parses a valid search term', () => {
    const result = cacSearchSchema.safeParse({ searchTerm: 'Baci Tech' });
    expect(result.success).toBe(true);
  });

  it('rejects a search term that is too short (1 char)', () => {
    const result = cacSearchSchema.safeParse({ searchTerm: 'B' });
    expect(result.success).toBe(false);
  });

  it('rejects an empty search term', () => {
    const result = cacSearchSchema.safeParse({ searchTerm: '' });
    expect(result.success).toBe(false);
  });

  it('rejects a search term exceeding 200 chars', () => {
    const result = cacSearchSchema.safeParse({
      searchTerm: 'A'.repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it('accepts a search term of exactly 2 chars', () => {
    const result = cacSearchSchema.safeParse({ searchTerm: 'AB' });
    expect(result.success).toBe(true);
  });

  it('accepts a search term of exactly 200 chars', () => {
    const result = cacSearchSchema.safeParse({
      searchTerm: 'A'.repeat(200),
    });
    expect(result.success).toBe(true);
  });
});

describe('cacVerifyFormSchema', () => {
  it('parses valid input', () => {
    const result = cacVerifyFormSchema.safeParse({
      rcNumber: 'RC123456',
      approvedName: 'Baci Technologies Ltd',
      merchantId: '11111111-1111-4111-8111-111111111111',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty rcNumber', () => {
    const result = cacVerifyFormSchema.safeParse({
      rcNumber: '',
      approvedName: 'Baci Technologies Ltd',
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty approvedName', () => {
    const result = cacVerifyFormSchema.safeParse({
      rcNumber: 'RC123456',
      approvedName: '',
    });
    expect(result.success).toBe(false);
  });

  it('rejects rcNumber exceeding 50 chars', () => {
    const result = cacVerifyFormSchema.safeParse({
      rcNumber: 'R'.repeat(51),
      approvedName: 'Baci Technologies Ltd',
    });
    expect(result.success).toBe(false);
  });

  it('rejects approvedName exceeding 200 chars', () => {
    const result = cacVerifyFormSchema.safeParse({
      rcNumber: 'RC123456',
      approvedName: 'A'.repeat(201),
    });
    expect(result.success).toBe(false);
  });
});

describe('bvnVerifySchema', () => {
  const validBVN = {
    bvn: '12345678901',
    firstName: 'John',
    lastName: 'Doe',
    dateOfBirth: '1990-01-01',
    mobileNo: '08012345678',
    merchantId: '11111111-1111-4111-8111-111111111111',
  };

  it('parses valid BVN data', () => {
    const result = bvnVerifySchema.safeParse(validBVN);
    expect(result.success).toBe(true);
  });

  it('requires an explicit merchant selection for BVN verification', () => {
    const { merchantId: _merchantId, ...withoutMerchantId } = validBVN;

    expect(bvnVerifySchema.safeParse(withoutMerchantId).success).toBe(false);
  });

  it('rejects BVN with fewer than 11 digits', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      bvn: '1234567890',
    });
    expect(result.success).toBe(false);
  });

  it('rejects BVN with more than 11 digits', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      bvn: '123456789012',
    });
    expect(result.success).toBe(false);
  });

  it('rejects BVN containing non-digit characters', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      bvn: '1234567890A',
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty firstName', () => {
    const result = bvnVerifySchema.safeParse({ ...validBVN, firstName: '' });
    expect(result.success).toBe(false);
  });

  it('rejects empty lastName', () => {
    const result = bvnVerifySchema.safeParse({ ...validBVN, lastName: '' });
    expect(result.success).toBe(false);
  });

  it('rejects empty dateOfBirth', () => {
    const result = bvnVerifySchema.safeParse({ ...validBVN, dateOfBirth: '' });
    expect(result.success).toBe(false);
  });

  it('treats empty mobileNo as omitted', () => {
    const result = bvnVerifySchema.safeParse({ ...validBVN, mobileNo: '' });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mobileNo).toBeUndefined();
    }
  });

  it('allows omitting mobileNo field', () => {
    const { mobileNo: _mobileNo, ...inputWithoutMobileNo } = validBVN;
    const result = bvnVerifySchema.safeParse(inputWithoutMobileNo);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mobileNo).toBeUndefined();
    }
  });

  it('rejects mobileNo without leading 0 (invalid Nigerian format)', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      mobileNo: '8012345678',
    });
    expect(result.success).toBe(false);
  });

  it('rejects mobileNo that is only 10 digits', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      mobileNo: '0801234567',
    });
    expect(result.success).toBe(false);
  });

  it('rejects dateOfBirth not in YYYY-MM-DD format', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      dateOfBirth: '01-01-1990',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid calendar date (e.g. Feb 31)', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      dateOfBirth: '2025-02-31',
    });
    expect(result.success).toBe(false);
  });

  it('rejects firstName exceeding 100 chars', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      firstName: 'A'.repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it('rejects lastName exceeding 100 chars', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      lastName: 'A'.repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it('accepts optional middleName and trims whitespace', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      middleName: '  Emeka  ',
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.middleName).toBe('Emeka');
    }
  });

  it('treats empty or whitespace-only middleName as omitted', () => {
    const emptyResult = bvnVerifySchema.safeParse({
      ...validBVN,
      middleName: '',
    });
    const whitespaceResult = bvnVerifySchema.safeParse({
      ...validBVN,
      middleName: '   ',
    });

    expect(emptyResult.success).toBe(true);
    if (emptyResult.success) {
      expect(emptyResult.data.middleName).toBeUndefined();
    }
    expect(whitespaceResult.success).toBe(true);
    if (whitespaceResult.success) {
      expect(whitespaceResult.data.middleName).toBeUndefined();
    }
  });

  it('rejects middleName exceeding 100 chars', () => {
    const result = bvnVerifySchema.safeParse({
      ...validBVN,
      middleName: 'A'.repeat(101),
    });
    expect(result.success).toBe(false);
  });
});
