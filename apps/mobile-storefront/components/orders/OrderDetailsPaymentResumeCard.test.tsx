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
import { fetchOrderRecord } from './order-details-data';
import { resumeOrderPayment } from './order-payment-resume';

let mockActiveCryptoPayment: Record<string, unknown> | null = null;
const mockClearCart = jest
  .fn<() => Promise<void>>()
  .mockResolvedValue(undefined);
const mockCheckoutPaymentOverlays = jest.fn((_props: unknown) => null);
const mockUseCheckoutCryptoPayment = jest.fn((_params: { total: number }) => ({
  cryptoPayment: mockActiveCryptoPayment,
  handleCryptoConfirm: jest.fn(),
  setCryptoPayment: jest.fn(),
  setPendingOrder: jest.fn(),
  setShowCryptoSelection: jest.fn(),
  showCryptoSelection: false,
}));

jest.mock('@/components/checkout/CheckoutPaymentOverlays', () => ({
  CheckoutPaymentOverlays: (props: unknown) =>
    mockCheckoutPaymentOverlays(props),
}));

jest.mock('@/components/checkout/use-checkout-crypto-payment', () => ({
  useCheckoutCryptoPayment: (params: { total: number }) =>
    mockUseCheckoutCryptoPayment(params),
}));

jest.mock('@/stores/cart-store', () => ({
  useCartStore: (
    selector: (state: { clearCart: typeof mockClearCart }) => unknown
  ) => selector({ clearCart: mockClearCart }),
}));

jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  useMerchantPaymentSettings: () => ({ data: undefined }),
}));

jest.mock('./use-order-resume-wallet-policy', () => ({
  useOrderResumeWalletPolicy: () => () => ({ held: true }),
}));

jest.mock('./order-details-data', () => ({
  fetchOrderRecord: jest.fn(),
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

const mockFetchOrderRecord = jest.mocked(fetchOrderRecord);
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
  amount_paid: 0,
  wallet_amount_used: 0,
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
    mockActiveCryptoPayment = null;
    mockFetchOrderRecord.mockResolvedValue(unpaidCreditDirectOrder);
    mockResumeOrderPayment.mockResolvedValue(undefined);
  });

  it('refreshes authoritative order balances before resuming payment', async () => {
    const partiallyPaidOrder: OrderDetails = {
      ...unpaidCreditDirectOrder,
      payment_status: 'partially_paid',
      amount_paid: 100000,
    };
    mockFetchOrderRecord.mockResolvedValue(partiallyPaidOrder);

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
      expect(mockFetchOrderRecord).toHaveBeenCalledWith(
        unpaidCreditDirectOrder.id,
        'cust-1'
      );
      expect(mockResumeOrderPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          order: partiallyPaidOrder,
          fallbackEmail: 'princejackson929@gmail.com',
        })
      );
    });
  });

  it('aborts resume and refreshes once when the server shows the order is already paid', async () => {
    const onOrderRefresh = jest.fn();
    mockFetchOrderRecord.mockResolvedValue({
      ...unpaidCreditDirectOrder,
      payment_status: 'paid',
      amount_paid: 523250,
    });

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

    expect(await screen.findByText(/no longer awaiting payment/i)).toBeTruthy();
    expect(mockResumeOrderPayment).not.toHaveBeenCalled();
    expect(onOrderRefresh).toHaveBeenCalledTimes(1);
  });

  it('fails closed when authoritative balance refresh fails', async () => {
    mockFetchOrderRecord.mockRejectedValue(new Error('network error'));

    render(
      <OrderDetailsPaymentResumeCard
        order={unpaidCreditDirectOrder}
        statusPalette={awaitingPalette}
      />
    );

    fireEvent.press(
      screen.getByRole('button', { name: 'Continue Credit Direct Payment' })
    );

    expect(
      await screen.findByText(/Could not verify the latest order balance/i)
    ).toBeTruthy();
    expect(mockResumeOrderPayment).not.toHaveBeenCalled();
  });

  it('displays an inline error and refreshes when resume reports ORDER_NOT_PAYABLE', async () => {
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

  it('updates the crypto amount baseline after refreshing a partially paid Juicyway order and passes the real clearCart callback', async () => {
    const juicywayOrder: OrderDetails = {
      ...unpaidCreditDirectOrder,
      payment_method: 'juicyway',
      payment_status: 'unpaid',
      total: 100000,
      amount_paid: 0,
    };
    const partiallyPaidJuicyway: OrderDetails = {
      ...juicywayOrder,
      payment_status: 'partially_paid',
      amount_paid: 40000,
    };
    mockFetchOrderRecord.mockResolvedValue(partiallyPaidJuicyway);
    const onOrderRefresh = jest.fn();

    render(
      <OrderDetailsPaymentResumeCard
        order={juicywayOrder}
        statusPalette={awaitingPalette}
        onOrderRefresh={onOrderRefresh}
      />
    );

    expect(mockUseCheckoutCryptoPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ total: 100000 })
    );
    expect(mockCheckoutPaymentOverlays).toHaveBeenLastCalledWith(
      expect.objectContaining({ clearCart: mockClearCart })
    );

    fireEvent.press(screen.getByRole('button', { name: 'Pay with Crypto' }));

    await waitFor(() => {
      expect(mockUseCheckoutCryptoPayment).toHaveBeenLastCalledWith(
        expect.objectContaining({ total: 60000 })
      );
      expect(onOrderRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it('hides the resume CTA once paid via realtime while keeping an active crypto payment modal mounted', () => {
    const juicywayOrder: OrderDetails = {
      ...unpaidCreditDirectOrder,
      payment_method: 'juicyway',
      payment_status: 'unpaid',
    };
    mockActiveCryptoPayment = {
      orderId: juicywayOrder.id,
      orderNumber: juicywayOrder.order_number,
      address: '0xabc',
      chain: 'ETH',
      currency: 'USDC',
      amount: 523250,
      cryptoAmount: '350',
      confirmationTime: '2m',
      reference: 'JW-123',
      paymentId: 'pay-123',
    };

    const { rerender } = render(
      <OrderDetailsPaymentResumeCard
        order={juicywayOrder}
        statusPalette={awaitingPalette}
      />
    );
    expect(screen.getByText('Complete your payment')).toBeTruthy();
    mockCheckoutPaymentOverlays.mockClear();

    rerender(
      <OrderDetailsPaymentResumeCard
        order={{ ...juicywayOrder, payment_status: 'paid' }}
        statusPalette={awaitingPalette}
      />
    );

    expect(screen.queryByText('Complete your payment')).toBeNull();
    expect(mockCheckoutPaymentOverlays).toHaveBeenCalledWith(
      expect.objectContaining({
        clearCart: mockClearCart,
        crypto: expect.objectContaining({
          cryptoPayment: mockActiveCryptoPayment,
        }),
      })
    );
  });

  it('does not render for paid, oxygen, credpal, or pay-on-delivery orders', () => {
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
          payment_method: 'credpal',
          payment_status: 'bnpl_pending',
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
