import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  getCustomerOrderStatusMeta,
  getCustomerOrderStatusPalette,
} from '@/lib/customer-order-status';
import { OrderDetailsTimelineCard } from './OrderDetailsTimelineCard';

const colors = {
  border: '#e5e7eb',
  card: '#ffffff',
  muted: '#f3f4f6',
  text: '#111827',
  textSecondary: '#6b7280',
} as const;

describe('OrderDetailsTimelineCard', () => {
  it('renders timeline steps and status summary', () => {
    const statusMeta = getCustomerOrderStatusMeta('processing');
    const statusPalette = getCustomerOrderStatusPalette('processing');

    render(
      <OrderDetailsTimelineCard
        shippingStatus="processing"
        statusMeta={statusMeta}
        statusPalette={statusPalette}
        colors={colors}
        onTrackOrder={jest.fn()}
      />
    );

    expect(screen.getByText('Order Status')).toBeTruthy();
    expect(screen.getByText('Placed')).toBeTruthy();
    expect(screen.getByText('Confirmed')).toBeTruthy();
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.getByText('Delivered')).toBeTruthy();
    expect(screen.getByText(statusMeta.label)).toBeTruthy();
    expect(screen.getByText(statusMeta.description)).toBeTruthy();
  });

  it('shows track button only when tracking number is available', () => {
    const onTrackOrder = jest.fn();
    const statusMeta = getCustomerOrderStatusMeta('shipped');
    const statusPalette = getCustomerOrderStatusPalette('shipped');

    const { rerender } = render(
      <OrderDetailsTimelineCard
        shippingStatus="shipped"
        statusMeta={statusMeta}
        statusPalette={statusPalette}
        colors={colors}
        onTrackOrder={onTrackOrder}
      />
    );

    expect(screen.queryByRole('button', { name: /track order/i })).toBeNull();

    rerender(
      <OrderDetailsTimelineCard
        shippingStatus="shipped"
        statusMeta={statusMeta}
        statusPalette={statusPalette}
        colors={colors}
        trackingNumber="TRACK123"
        onTrackOrder={onTrackOrder}
      />
    );

    fireEvent.press(screen.getByRole('button', { name: /track order/i }));
    expect(onTrackOrder).toHaveBeenCalledTimes(1);
  });

  it('shows processing and delivery timeframe guidance before delivery and hides it when delivered', () => {
    const awaitingMeta = getCustomerOrderStatusMeta('pending', 'Ogabassey', {
      paymentStatus: 'bnpl_pending',
      paymentMethod: 'credit_direct',
    });
    const awaitingPalette = getCustomerOrderStatusPalette('pending', {
      paymentStatus: 'bnpl_pending',
      paymentMethod: 'credit_direct',
    });

    const { rerender } = render(
      <OrderDetailsTimelineCard
        shippingStatus="pending"
        paymentStatus="bnpl_pending"
        paymentMethod="credit_direct"
        deliveryMethod="pickup_station"
        shippingProvider="GIGL"
        shippingCity="Calabar"
        shippingState="Cross River"
        statusMeta={awaitingMeta}
        statusPalette={awaitingPalette}
        colors={colors}
        onTrackOrder={jest.fn()}
      />
    );

    expect(
      screen.getByText(/Processing begins once payment is confirmed/i)
    ).toBeTruthy();
    expect(
      screen.getByText(
        /GIG Logistics station pickup in Calabar: estimated 2–5 business days/i
      )
    ).toBeTruthy();

    const deliveredMeta = getCustomerOrderStatusMeta('delivered');
    const deliveredPalette = getCustomerOrderStatusPalette('delivered');
    rerender(
      <OrderDetailsTimelineCard
        shippingStatus="delivered"
        statusMeta={deliveredMeta}
        statusPalette={deliveredPalette}
        colors={colors}
        onTrackOrder={jest.fn()}
      />
    );

    expect(
      screen.queryByText(/Processing begins once payment is confirmed/i)
    ).toBeNull();
  });
});
