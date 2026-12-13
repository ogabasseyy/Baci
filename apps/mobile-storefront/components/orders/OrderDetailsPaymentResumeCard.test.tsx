import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { getCustomerOrderStatusPalette } from '@/lib/customer-order-status';
import { OrderError } from '@/services/orders';
import { OrderDetailsPaymentResumeCard } from './OrderDetailsPaymentResumeCard';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { resumeOrderPayment } from './order-payment-resume';

jest.mock('@/components/checkout/CheckoutPaymentOverlays', () => ({
  CheckoutPaymentOverlays: () => null,
}));

jest.mock('@/components/checkout/use-checkout-crypto-payment', () => ({
  useCheckoutCryptoPayment: () => ({
    cryptoPayment: null,
    handleCryptoConfirm: jest.fn(),
    setCryptoPayment: jest.fn(),
    setPendingOrder: jest.fn(),
    setShowCryptoSelection: jest.fn(),
    showCryptoSelection: false,
  }),
}));

jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  useMerchantPaymentSettings: () => ({ data: undefined }),
}));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({
      user: { id: 'user-1', email: 'fallback@example.com' },
      customer: {
        id: 'cust-1',
        email: 'princejackson929@gmail.com',
        first_name: 'Prince',
        last_name: 'Davis',
        phone: '+2347054591055',
      },
    }),
}));

jest.mock('./order-payment-resume', () => {
  const actual = jest.requireActual<typeof import('./order-payment-resume')>(
    './order-payment-resume'
  );
  return {
    ...actual,
    resumeOrderPayment: jest.fn(),
  };
});

const mockResumeOrderPayment = jest.mocked(resumeOrderPayment);

const unpaidCreditDirectOrder: OrderDetails = {
  id: '296667b4-f3d5-430a-b13d-6574770b31a6',
  order_number: 'ORD-261210-00PF-6',
  shipping_status: 'pending',
  subtotal: 477045.46,
  shipping_fee: 17000,
  tax_amount: 34090.91,
  discount_amount: 4886.37,
  total: 523250,
  payment_method: 'credit_direct',
  payment_status: 'bnpl_pending',
  created_at: '2026-12-10T19:23:46.333Z',
  updated_at: '2026-12-10T19:24:10.785Z',
  shipping_address: {
    name: 'Prince Davis',
    phone: '+2347054591055',
    address: 'Presbyterian Drive',
    city: 'Calabar',
    state: 'Cross River',
  },
  items: [],
};

const awaitingPalette = getCustomerOrderStatusPalette('pending', {
  paymentStatus: 'bnpl_pending',
  paymentMethod: 'credit_direct',
});

describe('OrderDetailsPaymentResumeCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResumeOrderPayment.mockResolvedValue(undefined);
  });

  it('renders a Continue Credit Direct Payment CTA for bnpl_pending orders', async () => {
    render(
      <OrderDetailsPaymentResumeCard
        order={unpaidCreditDirectOrder}
        statusPalette={awaitingPalette}
      />
    );

    expect(screen.getByText('Complete your payment')).toBeTruthy();
    expect(screen.getByText(/Amount due:/)).toBeTruthy();

    fireEvent.press(
      screen.getByRole('button', { name: 'Continue Credit Direct Payment' })
    );

    await waitFor(() => {
      expect(mockResumeOrderPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          order: unpaidCreditDirectOrder,
          fallbackEmail: 'princejackson929@gmail.com',
        })
      );
    });
  });

  it('displays an inline error and refreshes when order is already settled', async () => {
    const onOrderRefresh = jest.fn();
    mockResumeOrderPayment.mockRejectedValue(
      new OrderError('This order is already paid.', 'ORDER_NOT_PAYABLE')
    );

    render(
      <OrderDetailsPaymentResumeCard
        order={unpaidCreditDirectOrder}
        statusPalette={awaitingPalette}
        onOrderRefresh={onOrderRefresh}
      />
    );

    fireEvent.press(
      screen.getByRole('button', { name: 'Continue Credit Direct Payment' })
    );

    expect(await screen.findByText('This order is already paid.')).toBeTruthy();
    expect(onOrderRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not render for paid, oxygen, or pay-on-delivery orders', () => {
    const { rerender } = render(
      <OrderDetailsPaymentResumeCard
        order={{ ...unpaidCreditDirectOrder, payment_status: 'paid' }}
        statusPalette={awaitingPalette}
      />
    );
    expect(screen.queryByText('Complete your payment')).toBeNull();

    rerender(
      <OrderDetailsPaymentResumeCard
        order={{
          ...unpaidCreditDirectOrder,
          payment_method: 'oxygen',
          payment_status: 'unpaid',
        }}
        statusPalette={awaitingPalette}
      />
    );
    expect(screen.queryByText('Complete your payment')).toBeNull();

    rerender(
      <OrderDetailsPaymentResumeCard
        order={{
          ...unpaidCreditDirectOrder,
          payment_method: 'pay_on_delivery',
          payment_status: 'unpaid',
        }}
        statusPalette={awaitingPalette}
      />
    );
    expect(screen.queryByText('Complete your payment')).toBeNull();
  });
});
