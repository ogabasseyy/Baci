import { describe, expect, it } from 'vitest';
import {
  buildBvnSubmissionSignature,
  formatBvnMismatchMessage,
} from './bvn-verification-helpers';

describe('formatBvnMismatchMessage', () => {
  it('returns field-specific messages for single mismatches', () => {
    expect(formatBvnMismatchMessage(['name'])).toContain(
      'Include your middle name'
    );
    expect(formatBvnMismatchMessage(['date_of_birth'])).toContain(
      'date of birth'
    );
    expect(formatBvnMismatchMessage(['mobile_number'])).toContain(
      'phone number linked to your BVN'
    );
  });

  it('formats multi-field mismatches and falls back on empty or unknown input', () => {
    expect(formatBvnMismatchMessage(['name', 'mobile_number'])).toBe(
      "Your name and mobile number don't match BVN records. Double-check your BVN details (including middle name and BVN-linked phone) before trying again."
    );
    expect(formatBvnMismatchMessage()).toBe(
      "The details don't match BVN records. Please check and try again."
    );
  });
});

describe('buildBvnSubmissionSignature', () => {
  it('delegates to shared signature normalization for form values', () => {
    const a = buildBvnSubmissionSignature('m-1', {
      bvn: '12345678901',
      firstName: ' John ',
      middleName: ' ',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    });
    const b = buildBvnSubmissionSignature('m-1', {
      bvn: '12345678901',
      firstName: 'John',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    });

    expect(a).toBe(b);
  });
});
