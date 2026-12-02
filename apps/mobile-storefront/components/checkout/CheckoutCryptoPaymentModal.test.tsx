import { jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { recordScopedOrderCartCleanup } from '@/lib/scoped-order-cart-cleanup';
import { type CartItem, useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { CheckoutCryptoPaymentModal } from './CheckoutCryptoPaymentModal';

const mockRouterReplace = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    replace: (...args: unknown[]) => mockRouterReplace(...args),
  },
}));

jest.mock('@/lib/clipboard', () => ({
  setClipboardString: jest.fn(async () => true),
}));

describe('CheckoutCryptoPaymentModal', () => {
  beforeEach(() => {
    mockRouterReplace.mockClear();
  });

  it("forwards the provider reference when I've sent the payment", async () => {
    const clearCart = jest.fn(async () => undefined);
    const onClosePayment = jest.fn();

    render(
      <CheckoutCryptoPaymentModal
        clearCart={clearCart as never}
        colors={Colors.light}
        cryptoPayment={{
          orderId: 'order-1',
          orderNumber: 'BAC-001',
          address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
          chain: 'TRX',
          currency: 'USDT',
          amount: 575000,
          cryptoAmount: '5.0',
          confirmationTime: '10 minutes',
          reference: 'jw-ref-1',
          paymentId: 'pay-1',
          trackingToken: 'track-1',
        }}
        onChangeSelection={jest.fn()}
        onClosePayment={onClosePayment}
      />
    );

    await act(async () => {
      fireEvent.press(screen.getByText("I've Sent the Payment"));
    });

    // Settlement polling consumes the durable completion claim on the
    // success route: without the reference the deferred conversion
    // cannot be reconciled to the Juicyway attempt.
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(onClosePayment).toHaveBeenCalledTimes(1);
    expect(mockRouterReplace).toHaveBeenCalledWith({
      pathname: '/order-success',
      params: {
        orderId: 'order-1',
        orderNumber: 'BAC-001',
        paymentMethod: 'juicyway',
        reference: 'jw-ref-1',
        trackingToken: 'track-1',
      },
    });
  });

  it('uses the recorded partial order scope on shared-cart crypto completion instead of clearing remaining items', async () => {
    const clearCart = jest.fn(async () => undefined);
    const mockRefresh = jest.fn(async () => undefined);
    const prevShared = useNativeSharedCartStore.getState();
    useNativeSharedCartStore.setState({
      enabled: true,
      refresh: mockRefresh as never,
    });
    recordScopedOrderCartCleanup('order-partial-shared', ['line-prepaid']);

    try {
      render(
        <CheckoutCryptoPaymentModal
          clearCart={clearCart as never}
          colors={Colors.light}
          cryptoPayment={{
            orderId: 'order-partial-shared',
            orderNumber: 'BAC-002',
            address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
            chain: 'TRX',
            currency: 'USDT',
            amount: 120000,
            cryptoAmount: '2.0',
            confirmationTime: '10 minutes',
            reference: 'jw-ref-2',
            paymentId: 'pay-2',
          }}
          onChangeSelection={jest.fn()}
          onClosePayment={jest.fn()}
        />
      );

      await act(async () => {
        fireEvent.press(screen.getByText("I've Sent the Payment"));
      });

      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(clearCart).not.toHaveBeenCalled();
    } finally {
      useNativeSharedCartStore.setState({
        enabled: prevShared.enabled,
        refresh: prevShared.refresh,
      });
    }
  });

  it('removes only recorded subset lines on local-cart crypto completion without calling clearCart', async () => {
    const clearCart = jest.fn(async () => undefined);
    const removeItem = jest.fn();
    const prevCart = useCartStore.getState();
    useNativeSharedCartStore.setState({ enabled: false });
    useCartStore.setState({
      items: [
        {
          id: 'line-prepaid',
          product_id: 'p1',
          name: 'TV',
          price: 500000,
          quantity: 1,
        },
        {
          id: 'line-pod',
          product_id: 'p2',
          name: 'Case',
          price: 10000,
          quantity: 1,
        },
      ] as unknown as CartItem[],
      removeItem: removeItem as never,
    });
    recordScopedOrderCartCleanup('order-partial-local', ['line-prepaid']);

    try {
      render(
        <CheckoutCryptoPaymentModal
          clearCart={clearCart as never}
          colors={Colors.light}
          cryptoPayment={{
            orderId: 'order-partial-local',
            orderNumber: 'BAC-003',
            address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
            chain: 'TRX',
            currency: 'USDT',
            amount: 500000,
            cryptoAmount: '5.0',
            confirmationTime: '10 minutes',
            reference: 'jw-ref-3',
            paymentId: 'pay-3',
          }}
          onChangeSelection={jest.fn()}
          onClosePayment={jest.fn()}
        />
      );

      await act(async () => {
        fireEvent.press(screen.getByText("I've Sent the Payment"));
      });

      expect(removeItem).toHaveBeenCalledTimes(1);
      expect(removeItem).toHaveBeenCalledWith('line-prepaid');
      expect(clearCart).not.toHaveBeenCalled();
    } finally {
      useCartStore.setState({
        items: prevCart.items,
        removeItem: prevCart.removeItem,
      });
    }
  });
});
