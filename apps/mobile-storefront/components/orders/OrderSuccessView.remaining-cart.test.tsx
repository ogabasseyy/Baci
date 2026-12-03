import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { type CartItem, useCartStore } from '@/stores/cart-store';
import { OrderSuccessView } from './OrderSuccessView';

const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { replace: (...args: unknown[]) => mockReplace(...args) },
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/ads/AdSlot', () => ({ AdSlot: () => null }));
jest.mock('@/components/icons/GoogleLogo', () => ({ GoogleLogo: () => null }));
jest.mock('@/components/icons/SuccessIcon', () => ({
  SuccessIcon: () => null,
}));
jest.mock('@/components/ui/PermissionModal', () => ({
  PermissionModal: () => null,
}));

describe('OrderSuccessView remaining cart observation', () => {
  beforeEach(() => {
    mockReplace.mockReset();
    useCartStore.setState({ items: [] });
  });

  it('observes live useCartStore items when remainingCartCount prop is omitted', () => {
    useCartStore.setState({
      items: [
        { id: 'c1', product_id: 'p1', name: 'TV', price: 500000, quantity: 1 },
        { id: 'c2', product_id: 'p2', name: 'Fan', price: 40000, quantity: 1 },
      ] as unknown as CartItem[],
    });

    render(
      <OrderSuccessView
        colors={Colors.light}
        isDark={false}
        onContinueShopping={jest.fn()}
        onPermissionDeny={jest.fn()}
        onPermissionGrant={jest.fn()}
        onViewOrders={jest.fn()}
        orderNumber="ORD-9001"
        paymentMethod="pay_on_delivery"
        showPermissionModal={false}
      />
    );

    expect(
      screen.getByText('You still have 2 items waiting in your cart')
    ).toBeTruthy();

    fireEvent.press(
      screen.getByRole('button', { name: 'Checkout remaining items' })
    );
    expect(mockReplace).toHaveBeenCalledWith('/checkout');
  });
});
