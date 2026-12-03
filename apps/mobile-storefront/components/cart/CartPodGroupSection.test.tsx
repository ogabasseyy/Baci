import { fireEvent, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import Colors from '@/constants/Colors';
import { CartPodGroupSection } from './CartPodGroupSection';

describe('CartPodGroupSection', () => {
  it('renders POD group header, subtotal warning, and calls onCheckoutGroup', () => {
    const onCheckoutGroup = jest.fn();
    const { getByText, getByRole } = render(
      <CartPodGroupSection
        variant="pod"
        itemCount={2}
        groupSubtotal={650000}
        formatPrice={(n) => `₦${n.toLocaleString()}`}
        colors={Colors.light}
        isDark={false}
        podGroupSummary={{
          eligible: false,
          reasonCode: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
          subtotal: '650000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: '500000.00',
          currency: 'NGN',
        }}
        onCheckoutGroup={onCheckoutGroup}
      >
        <Text>Phone Line</Text>
      </CartPodGroupSection>
    );

    expect(getByText('Pay on Delivery Eligible')).toBeTruthy();
    expect(getByText(/exceeds the maximum/i)).toBeTruthy();

    fireEvent.press(getByRole('button'));
    expect(onCheckoutGroup).toHaveBeenCalledTimes(1);
  });
});
