import { render, screen, waitFor } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import {
  fetchMobilePayForMeRequest,
  verifyMobilePayForMePayment,
} from '@/components/pay-for-me/pay-for-me-api';
import PayForMeScreen from './[token]';

jest.mock('expo-router', () => ({
  router: { replace: jest.fn() },
  Stack: { Screen: () => null },
  useLocalSearchParams: jest.fn(),
}));

jest.mock('@/stores/cart-store', () => ({
  formatPrice: (amount: number) => `₦${amount.toLocaleString()}`,
}));

jest.mock('@/components/pay-for-me/pay-for-me-api', () => ({
  fetchMobilePayForMeRequest: jest.fn(),
  initializeMobilePayForMePayment: jest.fn(),
  verifyMobilePayForMePayment: jest.fn(),
  formatPayForMeAmount: (amount: number) => `₦${amount.toLocaleString()}`,
  resolveMobilePayForMeOptions: () => ({
    fullMethods: ['paystack'],
    installmentMethods: ['oxygen', 'credit_direct'],
    oxygenBlockedReason: null,
  }),
}));

jest.mock('@/stores/auth-customer-hydration', () => ({
  hydrateCustomer: jest.fn(),
}));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: {
    getState: jest.fn(() => ({ customer: null, merchantId: 'mer-1' })),
    setState: jest.fn(),
  },
}));

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn(),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: { session: null },
      }),
    },
  },
}));

describe('PayForMeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects malformed tokens without calling the API', async () => {
    (useLocalSearchParams as jest.Mock).mockReturnValue({ token: 'bad' });
    render(<PayForMeScreen />);

    expect(
      await screen.findByText('This payment request link is invalid.')
    ).toBeTruthy();
    expect(fetchMobilePayForMeRequest).not.toHaveBeenCalled();
  });

  it('loads and displays a valid Pay for Me request', async () => {
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      token: 'pfm_0123456789abcdef0123456789abcdef',
    });
    (fetchMobilePayForMeRequest as jest.Mock).mockResolvedValue({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      order_number: 'ORD-777',
      requester_display_name: 'Kemi A.',
      payer_name: null,
      note: null,
      currency: 'NGN',
      subtotal: 100000,
      shipping_fee: 0,
      tax_amount: 0,
      discount_amount: 0,
      total: 100000,
      amount_paid: 0,
      outstanding_balance: 100000,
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
      items: [],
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
        korapay_enabled: false,
        juicyway_enabled: false,
        credit_direct_enabled: true,
        credit_direct_min_amount: 10000,
        credit_direct_max_amount: 1000000,
        oxygen_enabled: true,
        oxygen_available: true,
      },
    });

    render(<PayForMeScreen />);

    await waitFor(() => {
      expect(
        screen.getByText('Kemi A. wants you to pay for their order')
      ).toBeTruthy();
    });
  });

  it('consumes the callback reference query param on universal-link return and verifies immediately', async () => {
    const unpaidPayload = {
      token: 'pfm_0123456789abcdef0123456789abcdef',
      order_number: 'ORD-777',
      requester_display_name: 'Kemi A.',
      payer_name: null,
      note: null,
      currency: 'NGN',
      subtotal: 100000,
      shipping_fee: 0,
      tax_amount: 0,
      discount_amount: 0,
      total: 100000,
      amount_paid: 0,
      outstanding_balance: 100000,
      retained_shipping_kobo: 0,
      payment_status: 'pending',
      order_status: 'pending',
      is_paid: false,
      is_cancelled: false,
      is_expired: false,
      expires_at: '2026-12-20T00:00:00.000Z',
      oxygen_claimed: false,
      oxygen_claimed_by_me: false,
      has_gateway_attempt: true,
      has_local_credit: false,
      virtual_account: null,
      items: [],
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
        korapay_enabled: false,
        juicyway_enabled: false,
        credit_direct_enabled: true,
        credit_direct_min_amount: 10000,
        credit_direct_max_amount: 1000000,
        oxygen_enabled: true,
        oxygen_available: true,
      },
    };
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      reference: 'BAC-CALLBACK-777',
    });
    (fetchMobilePayForMeRequest as jest.Mock)
      .mockResolvedValueOnce(unpaidPayload)
      .mockResolvedValueOnce({
        ...unpaidPayload,
        is_paid: true,
        payment_status: 'paid',
        amount_paid: 100000,
        outstanding_balance: 0,
      });
    (verifyMobilePayForMePayment as jest.Mock).mockResolvedValueOnce({
      success: true,
      status: 'success',
    });

    render(<PayForMeScreen />);

    await waitFor(() => {
      expect(verifyMobilePayForMePayment).toHaveBeenCalledWith(
        'pfm_0123456789abcdef0123456789abcdef',
        'BAC-CALLBACK-777'
      );
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });
});
