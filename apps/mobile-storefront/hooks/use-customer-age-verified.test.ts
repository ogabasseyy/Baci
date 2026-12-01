import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';

let mockDateOfBirth: string | null | undefined;

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (
    selector: (state: {
      customer: { date_of_birth?: string | null } | null;
    }) => unknown
  ) =>
    selector({
      customer:
        mockDateOfBirth === undefined
          ? null
          : { date_of_birth: mockDateOfBirth },
    }),
}));

import { useCustomerAgeVerified } from './use-customer-age-verified';

describe('useCustomerAgeVerified', () => {
  beforeEach(() => {
    mockDateOfBirth = undefined;
  });

  it('returns false when no customer DOB is stored', () => {
    const { result } = renderHook(() => useCustomerAgeVerified());
    expect(result.current).toBe(false);
  });

  it('returns false for an under-18 DOB', () => {
    mockDateOfBirth = '2015-06-15';
    const { result } = renderHook(() => useCustomerAgeVerified());
    expect(result.current).toBe(false);
  });

  it('returns true for a verified 18+ adult DOB', () => {
    mockDateOfBirth = '1995-04-10';
    const { result } = renderHook(() => useCustomerAgeVerified());
    expect(result.current).toBe(true);
  });
});
