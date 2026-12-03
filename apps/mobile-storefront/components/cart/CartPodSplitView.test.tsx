import { fireEvent, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import Colors from '@/constants/Colors';
import type { CartItem } from '@/stores/cart-store';
import { CartPodSplitView, CartRemovedOnlineNotice } from './CartPodSplitView';
import type { CartPodSplitState } from './use-cart-pod-split';

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');
jest.mock('@/components/wallet/use-reduce-motion', () => ({
  useReduceMotion: () => false,
}));

describe('CartPodSplitView & CartRemovedOnlineNotice', () => {
  const colors = Colors.light;
  const formatPrice = (amount: number) => `₦${amount.toLocaleString()}`;

  it('renders both POD and online sections with divider actions and routes group checkouts', () => {
    const handleCheckout = jest.fn();
    const handleCheckoutGroup = jest.fn();
    const removeOnlineItems = jest.fn();
    const triggerHaptic = jest.fn();

    const podItem = {
      id: 'line-pod',
      product_id: 'prod-1',
      name: 'Tecno Phone',
      price: 200000,
      quantity: 1,
    } as unknown as CartItem;
    const onlineItem = {
      id: 'line-online',
      product_id: 'prod-2',
      name: 'iPhone 16',
      price: 500000,
      quantity: 1,
    } as unknown as CartItem;

    const podSplit: CartPodSplitState = {
      isSplitPodCart: true,
      podItems: [podItem],
      prepaidItems: [onlineItem],
      podGroupTotal: 200000,
      prepaidGroupTotal: 500000,
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '200000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
      },
      removedOnlineItemsCount: 0,
      removeOnlineItems,
      undoRemoveOnlineItems: jest.fn(),
    };

    const { getByText, getByLabelText } = render(
      <CartPodSplitView
        colors={colors}
        formatPrice={formatPrice}
        grandTotal={700000}
        handleCheckout={handleCheckout}
        handleCheckoutGroup={handleCheckoutGroup}
        isDark={false}
        podSplit={podSplit}
        renderCartItemCard={(item) => <Text key={item.id}>{item.name}</Text>}
        secureBadge={<Text>Secure checkout</Text>}
        triggerHaptic={triggerHaptic}
      />
    );

    expect(getByText('Tecno Phone')).toBeTruthy();
    expect(getByText('iPhone 16')).toBeTruthy();
    expect(getByText('Secure checkout')).toBeTruthy();

    fireEvent.press(
      getByLabelText('Prepay for all ₦700,000 with 1 delivery fee')
    );
    expect(handleCheckoutGroup).toHaveBeenCalledWith('all');

    fireEvent.press(getByLabelText('Remove online-only item'));
    expect(removeOnlineItems).toHaveBeenCalledTimes(1);
  });

  it('renders CartRemovedOnlineNotice with undo button and hides when count is zero', () => {
    const onUndo = jest.fn();
    const { queryByText, rerender, getByLabelText } = render(
      <CartRemovedOnlineNotice count={0} colors={colors} onUndo={onUndo} />
    );
    expect(queryByText(/Removed/i)).toBeNull();

    rerender(
      <CartRemovedOnlineNotice count={2} colors={colors} onUndo={onUndo} />
    );
    expect(queryByText(/Removed 2 online-only items/i)).toBeTruthy();
    fireEvent.press(getByLabelText('Undo removing online-only items'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});
