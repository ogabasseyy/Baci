import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import Colors from '@/constants/Colors';
import { useCartStore } from '@/stores/cart-store';
import {
  OrderSuccessRemainingCartNotice,
  OrderSuccessRemainingCartSlot,
} from './OrderSuccessRemainingCartNotice';

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');
jest.mock('expo-router', () => ({
  router: { replace: jest.fn() },
}));
jest.mock('@/stores/cart-store', () => ({
  useCartStore: jest.fn(),
}));

describe('OrderSuccessRemainingCartNotice & Slot', () => {
  const colors = Colors.light;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('hides when remainingCartCount is zero and triggers callback when items remain', () => {
    const onCheckoutRemaining = jest.fn();
    const { queryByText, rerender, getByLabelText } = render(
      <OrderSuccessRemainingCartNotice
        colors={colors}
        remainingCartCount={0}
        onCheckoutRemaining={onCheckoutRemaining}
      />
    );
    expect(queryByText(/waiting in your cart/i)).toBeNull();

    rerender(
      <OrderSuccessRemainingCartNotice
        colors={colors}
        remainingCartCount={1}
        onCheckoutRemaining={onCheckoutRemaining}
      />
    );
    expect(
      queryByText(/You still have 1 item waiting in your cart/i)
    ).toBeTruthy();
    fireEvent.press(getByLabelText('Checkout remaining items'));
    expect(onCheckoutRemaining).toHaveBeenCalledTimes(1);
  });

  it('subscribes to cart store count in OrderSuccessRemainingCartSlot and navigates to /checkout', () => {
    (useCartStore as unknown as jest.Mock).mockImplementation(
      (selector: (state: { items: unknown[] }) => number) =>
        selector({ items: [{ id: 'a' }, { id: 'b' }] })
    );

    const { getByText, getByLabelText } = render(
      <OrderSuccessRemainingCartSlot colors={colors} />
    );
    expect(
      getByText(/You still have 2 items waiting in your cart/i)
    ).toBeTruthy();
    fireEvent.press(getByLabelText('Checkout remaining items'));
    expect(router.replace).toHaveBeenCalledWith('/checkout');
  });
});
