import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useRef } from 'react';
import { useBNPLControllerLifecycle } from './bnpl-checkout-timers';

jest.mock('expo-router', () => ({
  router: {
    back: jest.fn(),
    replace: jest.fn(),
  },
}));

describe('useBNPLControllerLifecycle', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it('clears pending load timeouts and scheduled order navigation on unmount', () => {
    jest.useFakeTimers();
    const setCheckoutStatus = jest.fn();
    const setErrorMessage = jest.fn();

    const { result, unmount } = renderHook(() => {
      const statusRef = useRef<'loading' | 'ready' | 'success' | 'error'>(
        'loading'
      );
      return useBNPLControllerLifecycle({
        bnplUrl: 'https://usebaci.com/ogabassey/checkout/bnpl?orderId=order-1',
        setCheckoutStatus,
        setErrorMessage,
        statusRef,
      });
    });

    act(() => {
      result.current.scheduleLoadTimeout();
      result.current.getAppNavigation().scheduleOrderSuccess({
        gateway: 'credit_direct',
        orderId: 'order-1',
        paymentConfirmed: true,
      });
    });

    expect(jest.getTimerCount()).toBe(2);
    unmount();
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      jest.runAllTimers();
    });
    expect(setCheckoutStatus).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
