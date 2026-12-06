import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import Colors from '@/constants/Colors';
import { PayForMePayerView } from './PayForMePayerView';
import type { MobilePayForMeRequest } from './pay-for-me-api';

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'dismiss' }),
}));

const sampleData: MobilePayForMeRequest = {
  token: 'pfm_0123456789abcdef0123456789abcdef',
  order_number: 'ORD-550',
  requester_display_name: 'Ada O.',
  payer_name: 'Tunde',
  note: 'Please help clear this!',
  currency: 'NGN',
  subtotal: 120000,
  shipping_fee: 5000,
  tax_amount: 0,
  discount_amount: 0,
  total: 125000,
  amount_paid: 0,
  outstanding_balance: 125000,
  retained_shipping_kobo: 0,
  payment_status: 'unpaid',
  order_status: 'pending',
  is_paid: false,
  is_cancelled: false,
  is_expired: false,
  expires_at: '2026-12-20T00:00:00.000Z',
  oxygen_claimed: false,
  oxygen_claimed_by_me: false,
  has_gateway_attempt: false,
  has_local_credit: false,
  virtual_account: null,
  items: [
    {
      id: 'item-1',
      name: 'iPhone 15',
      quantity: 1,
      price: 120000,
      image_url: null,
      variant_name: '128GB',
    },
  ],
  merchant: {
    slug: 'ogabassey',
    business_name: 'Ogabassey',
    logo_url: null,
    country: 'NG',
  },
  capabilities: {
    paystack_enabled: true,
    paystack_subaccount_configured: true,
    wallet_paystack_dva_enabled: true,
    korapay_enabled: true,
    juicyway_enabled: true,
    credit_direct_enabled: true,
    credit_direct_min_amount: 30000,
    credit_direct_max_amount: 1000000,
    oxygen_enabled: true,
    oxygen_available: true,
  },
};

describe('PayForMePayerView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows requester headline, Pay in Full vs Pay in Installments (Oxygen + Credit Direct, no Klump)', async () => {
    const onRefresh = jest.fn();
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={onRefresh}
      />
    );

    expect(
      screen.getByText('Ada O. wants you to pay for their order')
    ).toBeTruthy();
    expect(screen.getByText('Pay in Full')).toBeTruthy();
    expect(screen.getByText('Pay in Installments')).toBeTruthy();

    fireEvent.press(screen.getByTestId('pfm-schedule-installments'));
    expect(screen.getByText('Oxygen')).toBeTruthy();
    expect(screen.getByText('Credit Direct')).toBeTruthy();
    expect(screen.queryByText(/Klump/i)).toBeNull();

    fireEvent.press(screen.getByTestId('pfm-submit-button'));
    await waitFor(() => {
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(
        expect.stringContaining(
          '/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
        )
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  it('renders terminal paid state', () => {
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{ ...sampleData, is_paid: true }}
        onRefresh={jest.fn()}
      />
    );
    expect(screen.getByText('Payment Completed')).toBeTruthy();
  });
});
