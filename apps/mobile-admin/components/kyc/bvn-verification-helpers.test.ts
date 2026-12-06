import { describe, expect, it } from 'vitest';
import {
  buildBvnSubmissionSignature,
  getBvnMismatchMessage,
} from './bvn-verification-helpers';

describe('getBvnMismatchMessage', () => {
  it('returns targeted messages for single field mismatches', () => {
    expect(getBvnMismatchMessage(['mobile_number'])).toBe(
      'The mobile number does not match the phone number linked to your BVN.'
    );
    expect(getBvnMismatchMessage(['date_of_birth'])).toBe(
      'The date of birth does not match your BVN records.'
    );
    expect(getBvnMismatchMessage(['name'])).toBe(
      'The name does not match your BVN records. Try adding your middle name if it appears on your BVN.'
    );
  });

  it('joins multiple mismatched fields and falls back when empty', () => {
    expect(getBvnMismatchMessage(['name', 'mobile_number'])).toBe(
      'The name and mobile number do not match your BVN records.'
    );
    expect(getBvnMismatchMessage()).toBe(
      "The details you provided don't match BVN records."
    );
  });
});

describe('buildBvnSubmissionSignature', () => {
  it('normalizes trimmed fields consistently', () => {
    const a = buildBvnSubmissionSignature({
      merchantId: 'merchant-1',
      bvn: '12345678901',
      firstName: ' John ',
      middleName: ' ',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    });
    const b = buildBvnSubmissionSignature({
      merchantId: 'merchant-1',
      bvn: '12345678901',
      firstName: 'John',
      middleName: '',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    });

    expect(a).toBe(b);
  });
});
