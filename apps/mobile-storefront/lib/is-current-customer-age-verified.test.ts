import { beforeEach, describe, expect, it, jest } from '@jest/globals';

let mockDateOfBirth: string | null | undefined;

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: {
    getState: () => ({
      customer:
        mockDateOfBirth === undefined
          ? null
          : { date_of_birth: mockDateOfBirth },
    }),
  },
}));

import { isCurrentCustomerAgeVerified } from './is-current-customer-age-verified';

describe('isCurrentCustomerAgeVerified', () => {
  beforeEach(() => {
    mockDateOfBirth = undefined;
  });

  it('returns false when signed out or missing DOB', () => {
    expect(isCurrentCustomerAgeVerified()).toBe(false);
  });

  it('returns false for an under-18 customer', () => {
    mockDateOfBirth = '2014-01-01';
    expect(isCurrentCustomerAgeVerified()).toBe(false);
  });

  it('returns true for an adult 18+ customer', () => {
    mockDateOfBirth = '1992-08-20';
    expect(isCurrentCustomerAgeVerified()).toBe(true);
  });
});
