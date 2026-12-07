import { act, renderHook } from '@testing-library/react-native';
import {
  INITIAL_PAY_FOR_ME_DETAILS,
  usePayForMeState,
} from './use-pay-for-me-state';

describe('usePayForMeState', () => {
  it('starts blank and valid when all optional fields are empty', () => {
    const { result } = renderHook(() => usePayForMeState());

    expect(result.current.payForMeDetails).toEqual(INITIAL_PAY_FOR_ME_DETAILS);
    expect(result.current.isPayForMeValid).toBe(true);
  });

  it('rejects malformed non-empty email and accepts valid email', () => {
    const { result } = renderHook(() => usePayForMeState());

    act(() => {
      result.current.setPayForMeDetails({
        name: 'Tunde',
        email: 'not-an-email',
        note: 'Thanks!',
      });
    });
    expect(result.current.isPayForMeValid).toBe(false);

    act(() => {
      result.current.setPayForMeDetails({
        name: 'Tunde',
        email: 'tunde@example.com',
        note: 'Thanks!',
      });
    });
    expect(result.current.isPayForMeValid).toBe(true);
  });
});
