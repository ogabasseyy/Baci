import { act, renderHook } from '@testing-library/react-native';
import {
  recordScopedOrderCartCleanup,
  resetScopedOrderCartCleanupForTests,
} from '@/lib/scoped-order-cart-cleanup';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { useBNPLCheckoutController } from './use-bnpl-checkout-controller';

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: jest.fn(async () => true),
  trackCheckoutPaymentFailed: jest.fn(),
  trackCheckoutPaymentStarted: jest.fn(async () => undefined),
}));

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

const mockClearCart = jest.fn(async () => undefined);
const mockRemoveItem = jest.fn();

jest.mock('@/stores/cart-store', () => ({
  useCartStore: Object.assign(
    (selector: (state: { clearCart: () => Promise<void> }) => unknown) =>
      selector({ clearCart: mockClearCart }),
    {
      getState: () => ({
        items: [],
        removeItem: mockRemoveItem,
      }),
    }
  ),
}));

describe('useBNPLCheckoutController scoped partial-cart cleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetScopedOrderCartCleanupForTests();
    useNativeSharedCartStore.setState({ enabled: false, refresh: undefined });
  });

  it('removes only recorded subset line IDs on BNPL completion instead of clearing the whole cart', async () => {
    recordScopedOrderCartCleanup('order-bnpl-partial', ['line-online-only']);

    const { result } = renderHook(() =>
      useBNPLCheckoutController({
        apiBaseUrl: 'https://usebaci.com',
        params: {
          gateway: 'credit_direct',
          orderId: 'order-bnpl-partial',
          amount: '500000',
        },
      })
    );

    await act(async () => {
      await result.current.handleNavigationChange({
        url: 'https://usebaci.com/order-success?reference=cd-ref-1',
      } as never);
    });

    expect(mockRemoveItem).toHaveBeenCalledTimes(1);
    expect(mockRemoveItem).toHaveBeenCalledWith('line-online-only');
    expect(mockClearCart).not.toHaveBeenCalled();
  });

  it('refreshes the shared cart instead of clearing on shared-cart BNPL completion', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    useNativeSharedCartStore.setState({ enabled: true, refresh });
    recordScopedOrderCartCleanup('order-bnpl-shared', ['line-online-only']);

    const { result } = renderHook(() =>
      useBNPLCheckoutController({
        apiBaseUrl: 'https://usebaci.com',
        params: {
          gateway: 'klump',
          orderId: 'order-bnpl-shared',
          amount: '500000',
        },
      })
    );

    await act(async () => {
      await result.current.handleNavigationChange({
        url: 'https://usebaci.com/order-success?reference=klump-ref-1',
      } as never);
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(mockClearCart).not.toHaveBeenCalled();
    expect(mockRemoveItem).not.toHaveBeenCalled();
  });
});
