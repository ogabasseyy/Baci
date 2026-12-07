import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { switchSavedOxygenOrderPayment } from '@/services/oxygen/switch-order-payment';
import { OxygenOrderPaymentSwitch } from './OxygenOrderPaymentSwitch';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  ...jest.requireActual<typeof import('@/hooks/useMerchantPaymentSettings')>(
    '@/hooks/useMerchantPaymentSettings'
  ),
  useMerchantPaymentSettings: () => ({
    data: {
      paystack_enabled: true,
      korapay_enabled: false,
      juicyway_enabled: true,
      credpal_enabled: false,
      credit_direct_enabled: true,
      klump_enabled: true,
      klump_min_amount: 10000,
      klump_max_amount: 1000000,
      pay_on_delivery_enabled: true,
      wallet_order_auto_debit_enabled: false,
      wallet_paystack_dva_enabled: true,
      vat_registration_status: 'unregistered',
      vat_rate: 7.5,
      shipping_insurance_enabled: false,
    },
  }),
}));
jest.mock('@/components/checkout/use-checkout-crypto-payment', () => ({
  useCheckoutCryptoPayment: () => ({
    showCryptoSelection: false,
    setShowCryptoSelection: jest.fn(),
    cryptoPayment: null,
    setCryptoPayment: jest.fn(),
    setPendingOrder: jest.fn(),
    handleCryptoConfirm: jest.fn(),
  }),
}));
jest.mock('@/components/checkout/CheckoutPaymentOverlays', () => ({
  CheckoutPaymentOverlays: () => null,
}));
jest.mock('@/services/oxygen/switch-order-payment', () => ({
  switchSavedOxygenOrderPayment: jest.fn(async () => undefined),
}));

const defaultProps = {
  orderId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
  orderNumber: 'ORD-401',
  total: 200000,
  payableTotal: 150000,
  currency: 'NGN',
  trackingToken: 'trk_saved_order_1',
  customerEmail: 'ada@example.test',
  customerName: 'Ada Lovelace',
  customerPhone: '08012345678',
  onBack: jest.fn(),
};

describe('OxygenOrderPaymentSwitch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows alternative payment options for the saved order without Oxygen or wallet toggles and submits with saved order context', async () => {
    render(<OxygenOrderPaymentSwitch {...defaultProps} />);

    expect(screen.getByText('Order #ORD-401')).toBeTruthy();
    expect(screen.queryByText('Oxygen')).toBeNull();
    expect(screen.queryByText(/Use wallet/i)).toBeNull();

    fireEvent.press(screen.getByRole('radio', { name: /Pay in Full/ }));
    expect(screen.queryByText('Pay on Delivery')).toBeNull();
    fireEvent.press(screen.getByRole('radio', { name: /Pay with Card/ }));

    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', { name: /Continue to payment/i })
      );
    });

    await waitFor(() =>
      expect(switchSavedOxygenOrderPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: defaultProps.orderId,
          merchantId: defaultProps.merchantId,
          userId: defaultProps.userId,
          trackingToken: defaultProps.trackingToken,
          customerEmail: defaultProps.customerEmail,
          payableTotal: 150000,
          selectedPayment: 'paystack',
        })
      )
    );
  });

  it('surfaces submission errors without losing the switcher and calls onBack on Back', async () => {
    jest
      .mocked(switchSavedOxygenOrderPayment)
      .mockRejectedValueOnce(new Error('Could not update payment method'));

    render(<OxygenOrderPaymentSwitch {...defaultProps} />);

    fireEvent.press(screen.getByRole('radio', { name: /Pay in Full/ }));
    fireEvent.press(screen.getByRole('radio', { name: /Pay with Card/ }));

    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', { name: /Continue to payment/i })
      );
    });

    expect(
      await screen.findByText('Could not update payment method')
    ).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(defaultProps.onBack).toHaveBeenCalledTimes(1);
  });
});
