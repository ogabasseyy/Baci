import { act, renderHook } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useCartCheckoutRecovery } from './use-cart-checkout-recovery';
import { useCartGroupedCheckout } from './use-cart-grouped-checkout';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

jest.mock('./use-cart-checkout-recovery', () => ({
  useCartCheckoutRecovery: jest.fn(),
}));

describe('useCartGroupedCheckout', () => {
  const mockUseRecovery = useCartCheckoutRecovery as jest.Mock;
  const mockPush = router.push as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseRecovery.mockImplementation((onRecovered: () => void) => ({
      isPending: () => false,
      isPreparing: false,
      recoverCheckout: jest.fn(async () => {
        onRecovered();
      }),
    }));
  });

  it('routes authenticated shoppers to scoped checkout params for pod and prepaid groups and plain /checkout for all', () => {
    const triggerHaptic = jest.fn();
    const onRequireIdentity = jest.fn();

    const { result } = renderHook(() =>
      useCartGroupedCheckout({
        isAuthenticated: true,
        triggerHaptic,
        onRequireIdentity,
      })
    );

    act(() => {
      result.current.handleCheckoutGroup('pod');
    });
    expect(triggerHaptic).toHaveBeenCalledTimes(1);
    expect(result.current.checkoutGroupTarget).toBe('pod');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/checkout',
      params: { group: 'pod' },
    });

    act(() => {
      result.current.handleCheckoutGroup('prepaid');
    });
    expect(result.current.checkoutGroupTarget).toBe('prepaid');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/checkout',
      params: { group: 'prepaid' },
    });

    act(() => {
      result.current.handleCheckout();
    });
    expect(result.current.checkoutGroupTarget).toBe('all');
    expect(mockPush).toHaveBeenCalledWith('/checkout');
    expect(onRequireIdentity).not.toHaveBeenCalled();
  });

  it('gates unauthenticated shoppers behind onRequireIdentity while preserving the requested group target', () => {
    const triggerHaptic = jest.fn();
    const onRequireIdentity = jest.fn();

    const { result } = renderHook(() =>
      useCartGroupedCheckout({
        isAuthenticated: false,
        triggerHaptic,
        onRequireIdentity,
      })
    );

    act(() => {
      result.current.handleCheckoutGroup('prepaid');
    });

    expect(result.current.checkoutGroupTarget).toBe('prepaid');
    expect(onRequireIdentity).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('does not navigate when checkout recovery aborts before invoking the callback', () => {
    mockUseRecovery.mockImplementation(() => ({
      isPending: () => false,
      isPreparing: true,
      recoverCheckout: jest.fn(async () => undefined),
    }));

    const triggerHaptic = jest.fn();
    const onRequireIdentity = jest.fn();

    const { result } = renderHook(() =>
      useCartGroupedCheckout({
        isAuthenticated: true,
        triggerHaptic,
        onRequireIdentity,
      })
    );

    expect(result.current.isPreparing).toBe(true);
    act(() => {
      result.current.handleCheckoutGroup('pod');
    });

    expect(triggerHaptic).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    expect(onRequireIdentity).not.toHaveBeenCalled();
  });
});
