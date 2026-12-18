import { router } from 'expo-router';
import { Alert } from 'react-native';
import { OrderError } from '@/services/orders.errors';
import { handleCheckoutSubmitError } from './checkout-submit-error';

jest.mock('@/services/orders', () => {
  const actual = jest.requireActual('@/services/orders.errors');
  return { OrderError: actual.OrderError };
});

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentFailed: jest.fn(),
  trackError: jest.fn(),
}));

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

jest.mock('@/stores/cart-store', () => ({
  useCartStore: {
    getState: () => ({ items: [], removeItem: jest.fn() }),
  },
}));

describe('handleCheckoutSubmitError AUTH_ERROR reauth routing', () => {
  beforeEach(() => {
    jest.mocked(router.push).mockClear();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('routes AUTH_ERROR Sign In action to /auth/login?reauth=1 so an existing stale session can re-authenticate', () => {
    handleCheckoutSubmitError(
      new OrderError('Session expired. Please sign in again.', 'AUTH_ERROR'),
      'oxygen' as Parameters<typeof handleCheckoutSubmitError>[1]
    );

    expect(Alert.alert).toHaveBeenCalledWith(
      'Session Expired',
      'Please sign in again to complete your order.',
      expect.any(Array)
    );
    const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
    buttons?.find((button) => button.text === 'Sign In')?.onPress?.();
    expect(router.push).toHaveBeenCalledWith('/auth/login?reauth=1');
  });
});
