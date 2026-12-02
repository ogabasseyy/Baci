import { render } from '@testing-library/react-native';
import { ScrollView, Text } from 'react-native';
import { OrderSuccessScroll } from './OrderSuccessScroll';

describe('OrderSuccessScroll', () => {
  it('renders children directly inside SafeAreaView when embedded and wraps in ScrollView when standalone', () => {
    const { getByText, UNSAFE_queryByType, rerender } = render(
      <OrderSuccessScroll embedded={true} color="#ffffff">
        <Text>Order confirmed</Text>
      </OrderSuccessScroll>
    );

    expect(getByText('Order confirmed')).toBeTruthy();
    expect(UNSAFE_queryByType(ScrollView)).toBeNull();

    rerender(
      <OrderSuccessScroll embedded={false} color="#ffffff">
        <Text>Order confirmed</Text>
      </OrderSuccessScroll>
    );
    expect(getByText('Order confirmed')).toBeTruthy();
    expect(UNSAFE_queryByType(ScrollView)).not.toBeNull();
  });
});
