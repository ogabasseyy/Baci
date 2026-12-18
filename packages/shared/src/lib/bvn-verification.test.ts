import { describe, expect, it } from 'vitest';
import {
  buildBvnSubmissionSignature,
  formatBvnMismatchFieldList,
  joinListWithAnd,
} from './bvn-verification';

describe('joinListWithAnd', () => {
  it('formats zero, one, two, and three items cleanly', () => {
    expect(joinListWithAnd([])).toBe('');
    expect(joinListWithAnd(['name'])).toBe('name');
    expect(joinListWithAnd(['name', 'mobile number'])).toBe(
      'name and mobile number'
    );
    expect(joinListWithAnd(['name', 'date of birth', 'mobile number'])).toBe(
      'name, date of birth, and mobile number'
    );
  });
});

describe('formatBvnMismatchFieldList', () => {
  it('returns null when fewer than two known fields are supplied', () => {
    expect(formatBvnMismatchFieldList()).toBeNull();
    expect(formatBvnMismatchFieldList(['name'])).toBeNull();
    expect(formatBvnMismatchFieldList(['name', 'unknown_field'])).toBeNull();
  });

  it('joins two or more known mismatch fields with readable labels', () => {
    expect(formatBvnMismatchFieldList(['name', 'mobile_number'])).toBe(
      'name and mobile number'
    );
    expect(
      formatBvnMismatchFieldList(['name', 'date_of_birth', 'mobile_number'])
    ).toBe('name, date of birth, and mobile number');
  });
});

describe('buildBvnSubmissionSignature', () => {
  it('normalizes trimmed whitespace and missing optional fields consistently', () => {
    const first = buildBvnSubmissionSignature({
      merchantId: 'merchant-1',
      bvn: ' 12345678901 ',
      firstName: ' John ',
      middleName: undefined,
      lastName: ' Doe ',
      dateOfBirth: '1990-01-15',
      mobileNo: ' 08012345678 ',
    });
    const second = buildBvnSubmissionSignature({
      merchantId: 'merchant-1',
      bvn: '12345678901',
      firstName: 'John',
      middleName: '  ',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    });

    expect(first).toBe(second);
  });

  it('produces distinct signatures when merchantId or any identity field changes', () => {
    const base = {
      merchantId: 'merchant-1',
      bvn: '12345678901',
      firstName: 'John',
      middleName: '',
      lastName: 'Doe',
      dateOfBirth: '1990-01-15',
      mobileNo: '08012345678',
    };

    expect(buildBvnSubmissionSignature(base)).not.toBe(
      buildBvnSubmissionSignature({ ...base, merchantId: 'merchant-2' })
    );
    expect(buildBvnSubmissionSignature(base)).not.toBe(
      buildBvnSubmissionSignature({ ...base, middleName: 'Emeka' })
    );
  });
});
