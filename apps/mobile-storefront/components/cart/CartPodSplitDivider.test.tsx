import { fireEvent, render } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { CartPodSplitDivider } from './CartPodSplitDivider';

describe('CartPodSplitDivider', () => {
  it('renders 2 delivery fees notice and triggers prepay and remove callbacks', () => {
    const onPrepayAll = jest.fn();
    const onRemoveOnlineItems = jest.fn();

    const { getByRole, getByText } = render(
      <CartPodSplitDivider
        combinedTotal={450000}
        onlineItemCount={1}
        formatPrice={(n) => `₦${n.toLocaleString()}`}
        colors={Colors.light}
        isDark={false}
        onPrepayAll={onPrepayAll}
        onRemoveOnlineItems={onRemoveOnlineItems}
      />
    );

    expect(getByText(/Separate checkouts apply 2 delivery fees/i)).toBeTruthy();

    fireEvent.press(getByRole('button', { name: /Prepay for all/i }));
    expect(onPrepayAll).toHaveBeenCalledTimes(1);

    fireEvent.press(getByRole('button', { name: /Remove online-only item/i }));
    expect(onRemoveOnlineItems).toHaveBeenCalledTimes(1);
  });
});
