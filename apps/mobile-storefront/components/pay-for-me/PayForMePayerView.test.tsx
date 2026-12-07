import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Colors from '@/constants/Colors';
import { supabase } from '@/lib/supabase';
import { hydrateCustomer } from '@/stores/auth-customer-hydration';
import { useAuthStore } from '@/stores/auth-store';
import { PayForMePayerView } from './PayForMePayerView';
import type { MobilePayForMeRequest } from './pay-for-me-api';

jest.mock('@/stores/auth-customer-hydration', () => ({
  hydrateCustomer: jest.fn(),
}));

jest.mock('@/stores/auth-store', () => {
  const state = {
    user: null as unknown,
    session: null as unknown,
    customer: null as { id: string; merchant_id?: string } | null,
    merchantId: 'mer-1' as string | null,
  };
  return {
    useAuthStore: {
      getState: jest.fn(() => state),
      setState: jest.fn((partial: Partial<typeof state>) => {
        Object.assign(state, partial);
      }),
    },
  };
});

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'dismiss' }),
}));

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: { session: { access_token: 'borrower-jwt-123' } },
      }),
    },
  },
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
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: { access_token: 'borrower-jwt-123' } },
    } as never);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('claims Oxygen natively for signed-in borrowers and opens Credit Direct in browser without Klump', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        orderId: '11111111-1111-4111-8111-111111111111',
        merchantId: 'mer-1',
        alreadyClaimed: false,
      }),
    }) as unknown as typeof fetch;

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
    fireEvent.press(screen.getByTestId('pfm-schedule-installments'));
    expect(screen.getByText('Oxygen')).toBeTruthy();
    expect(screen.getByText('Credit Direct')).toBeTruthy();
    expect(screen.queryByText(/Klump/i)).toBeNull();

    // Oxygen is selected by default on installments tab and claims natively.
    fireEvent.press(screen.getByTestId('pfm-submit-button'));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith({
        pathname: '/oxygen-checkout',
        params: { orderId: '11111111-1111-4111-8111-111111111111' },
      });
    });

    // Credit Direct opens the browser-only web handoff path with ?method=credit_direct and refreshes on return.
    fireEvent.press(screen.getByText('Credit Direct'));
    fireEvent.press(screen.getByTestId('pfm-submit-button'));
    await waitFor(() => {
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(
        expect.stringContaining(
          '/pay-for-me-web/pfm_0123456789abcdef0123456789abcdef?method=credit_direct'
        )
      );
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  it('formats non-NGN Pay for Me totals and CTA using the order currency', () => {
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          currency: 'USD',
          total: 250,
          outstanding_balance: 250,
          items: [{ ...sampleData.items[0], price: 250 }],
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getAllByText('$250.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Pay $250.00 Now')).toBeTruthy();
  });

  it('disables crypto resubmission after showing instructions and polls until paid', async () => {
    jest.useFakeTimers();
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          crypto_payment: {
            address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
            chain: 'TRX',
            currency: 'USDT',
            crypto_amount: '82.50',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...sampleData,
          is_paid: true,
          payment_status: 'paid',
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Pay with Crypto'));
    fireEvent.changeText(
      screen.getByTestId('pfm-payer-email'),
      'tunde@example.com'
    );
    fireEvent.changeText(screen.getByTestId('pfm-payer-phone'), '08012345678');
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(
        screen.getByText('TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE')
      ).toBeTruthy();
    });

    const submitButton = screen.getByTestId('pfm-submit-button');
    expect(submitButton.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(submitButton);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/initialize'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer borrower-jwt-123',
        }),
      })
    );

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(() => {
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });

  it('keeps polling card verification when pending and disables CTA until settled', async () => {
    jest.useFakeTimers();
    const fetchMock = jest
      .fn()
      // 1. Initialize Paystack card redirect with reference
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          authorization_url: 'https://checkout.paystack.com/pay123',
          reference: 'BAC-CARD-PEND',
        }),
      })
      // 2. Initial post-browser verify returns pending
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: false, status: 'pending' }),
      })
      // 3. Poll tick verify returns success
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, status: 'success' }),
      })
      // 4. Poll tick request refresh returns paid order
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...sampleData,
          is_paid: true,
          payment_status: 'paid',
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.changeText(
      screen.getByTestId('pfm-payer-email'),
      'tunde@example.com'
    );
    fireEvent.changeText(screen.getByTestId('pfm-payer-phone'), '08012345678');
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('Confirming payment...')).toBeTruthy();
    });
    expect(
      screen.getByTestId('pfm-submit-button').props.accessibilityState?.disabled
    ).toBe(true);

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(() => {
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });

  it('renders terminal paid state with the original order total when outstanding_balance is zero', () => {
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          is_paid: true,
          payment_status: 'paid',
          amount_paid: 125000,
          outstanding_balance: 0,
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getByText('Payment Completed')).toBeTruthy();
    expect(screen.getByText('Total Paid')).toBeTruthy();
    expect(screen.getByText('₦125,000')).toBeTruthy();
    expect(screen.queryByText('₦0')).toBeNull();
  });

  it('restores pending crypto instructions on reopen and keeps CTA disabled when switching to Card', () => {
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          pending_crypto_payment: {
            address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
            chain: 'TRX',
            currency: 'USDT',
            crypto_amount: '82.50',
            reference: 'baci_crypto_reopen',
          },
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getByText('TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE')).toBeTruthy();
    fireEvent.press(screen.getByTestId('pfm-method-paystack'));
    expect(
      screen.getByTestId('pfm-submit-button').props.accessibilityState?.disabled
    ).toBe(true);
  });

  it('passes an encoded Pay-for-Me returnTo path when an unauthenticated guest chooses Oxygen', async () => {
    jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null },
    } as never);

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.press(screen.getByTestId('pfm-schedule-installments'));
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith({
        pathname: '/auth/login',
        params: {
          returnTo: encodeURIComponent(
            '/pay-for-me/pfm_0123456789abcdef0123456789abcdef?merchant_slug=ogabassey'
          ),
        },
      });
    });
  });

  it('fetches /api/csrf and sends x-csrf-token when an unauthenticated guest initializes payment', async () => {
    jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null },
    } as never);

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: 'guest-csrf-token-123' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          dva: {
            bank_name: 'Wema Bank',
            account_number: '9988776655',
            account_name: 'Ogabassey / Tunde',
          },
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.press(screen.getByTestId('pfm-method-bank_transfer'));
    fireEvent.changeText(
      screen.getByTestId('pfm-payer-email'),
      'guest@example.com'
    );
    fireEvent.changeText(screen.getByTestId('pfm-payer-phone'), '08012345678');
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('9988776655')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/api/csrf'),
      expect.objectContaining({ credentials: 'include' })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(
        '/api/storefront/pay-for-me/pfm_0123456789abcdef0123456789abcdef/initialize'
      ),
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          'x-csrf-token': 'guest-csrf-token-123',
        }),
      })
    );
  });

  it('does not declare payment complete while verify is pending inventory confirmation even if refresh returns is_paid', async () => {
    jest.useFakeTimers();
    const fetchMock = jest
      .fn()
      // 1. Initialize card redirect
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          authorization_url: 'https://checkout.paystack.com/pay-serial',
          reference: 'BAC-SERIAL-PEND',
        }),
      })
      // 2. Post-browser verify returns pending
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: false, status: 'pending' }),
      })
      // 3. Poll tick 1: verify still pending (inventory unconfirmed)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: false, status: 'pending' }),
      })
      // 4. Poll tick 1: request refresh already reads is_paid: true
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...sampleData,
          is_paid: true,
          payment_status: 'paid',
        }),
      })
      // 5. Poll tick 2: verify confirms inventory & payment
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, status: 'success' }),
      })
      // 6. Poll tick 2: request refresh returns paid
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...sampleData,
          is_paid: true,
          payment_status: 'paid',
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.changeText(
      screen.getByTestId('pfm-payer-email'),
      'tunde@example.com'
    );
    fireEvent.changeText(screen.getByTestId('pfm-payer-phone'), '08012345678');
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('Confirming payment...')).toBeTruthy();
    });

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Payment Completed')).toBeNull();
    expect(screen.getByText('Confirming payment...')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await waitFor(() => {
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });

  it('sends the borrower Bearer token during bnpl_pending polling so oxygen_claimed_by_me stays authenticated', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        ...sampleData,
        payment_method: 'oxygen',
        payment_status: 'bnpl_pending',
        oxygen_claimed: true,
        oxygen_claimed_by_me: true,
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          payment_method: 'oxygen',
          payment_status: 'bnpl_pending',
          oxygen_claimed: true,
          oxygen_claimed_by_me: true,
        }}
        onRefresh={jest.fn()}
      />
    );

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/storefront/pay-for-me/pfm_0123456789abcdef0123456789abcdef?merchant_slug=ogabassey'
        ),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer borrower-jwt-123',
          }),
        })
      );
    });
  });

  it('hydrates the newly created or linked merchant customer into useAuthStore after claiming Oxygen before navigating', async () => {
    useAuthStore.setState({
      customer: null,
      merchantId: 'mer-1',
    });
    jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: {
        session: {
          access_token: 'borrower-jwt-new',
          user: { id: 'user-new-1', email: 'newborrower@example.com' },
        },
      },
    } as never);
    jest.mocked(hydrateCustomer).mockResolvedValueOnce({
      id: 'cust-new-1',
      merchant_id: 'mer-1',
      user_id: 'user-new-1',
      email: 'newborrower@example.com',
    });
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        orderId: '22222222-2222-4222-8222-222222222222',
        merchantId: 'mer-1',
        alreadyClaimed: false,
      }),
    }) as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={sampleData}
        onRefresh={jest.fn()}
      />
    );

    fireEvent.press(screen.getByTestId('pfm-schedule-installments'));
    fireEvent.press(screen.getByTestId('pfm-submit-button'));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith({
        pathname: '/oxygen-checkout',
        params: { orderId: '22222222-2222-4222-8222-222222222222' },
      });
    });

    expect(hydrateCustomer).toHaveBeenCalledWith({
      merchantId: 'mer-1',
      user: { id: 'user-new-1', email: 'newborrower@example.com' },
      useTimeout: false,
    });
    expect(useAuthStore.getState().customer?.id).toBe('cust-new-1');
  });

  it('keeps verifying a callback reference even when the share link has already expired', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, status: 'success' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...sampleData,
          is_expired: true,
          is_paid: true,
          payment_status: 'paid',
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{ ...sampleData, is_expired: true }}
        initialReference="BAC-EXPIRED-CB"
        onRefresh={jest.fn()}
      />
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/verify?reference=BAC-EXPIRED-CB')
      );
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });

  it('keeps only Credit Direct resumable during bnpl_pending and keeps Juicyway selectable for a pending Juicyway session', () => {
    const first = render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          payment_method: 'credit_direct',
          payment_status: 'bnpl_pending',
        }}
        onRefresh={jest.fn()}
      />
    );
    expect(screen.getByText('Credit Direct')).toBeTruthy();
    expect(screen.queryByText(/Pay with Card/i)).toBeNull();
    first.unmount();

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          has_gateway_attempt: true,
          pending_crypto_payment: null,
          has_pending_juicyway_session: true,
        }}
        onRefresh={jest.fn()}
      />
    );
    expect(screen.getByText(/Pay with Crypto/i)).toBeTruthy();
    expect(screen.queryByText(/Pay with Card/i)).toBeNull();
  });

  it('keeps polling and shows Confirming Your Payment when an expired link is bnpl_pending', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        ...sampleData,
        is_expired: true,
        is_paid: true,
        payment_status: 'paid',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          is_expired: true,
          payment_method: 'credit_direct',
          payment_status: 'bnpl_pending',
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getByText('Confirming Your Payment')).toBeTruthy();
    expect(screen.queryByText('Payment Link Expired')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(() => {
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });

  it('keeps Oxygen selectable (and hides Credit Direct) when Oxygen claimant is in bnpl_pending', () => {
    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          payment_method: 'oxygen',
          payment_status: 'bnpl_pending',
          oxygen_claimed: true,
          oxygen_claimed_by_me: true,
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getByText('Continue with Oxygen')).toBeTruthy();
    expect(screen.queryByText('Credit Direct')).toBeNull();
  });

  it('keeps issued DVA transfer details visible and polling after link expiry', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        ...sampleData,
        is_expired: true,
        is_paid: true,
        payment_status: 'paid',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <PayForMePayerView
        colors={Colors.light}
        data={{
          ...sampleData,
          is_expired: true,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '9911223344',
            account_name: 'Ogabassey / Tunde',
          },
        }}
        onRefresh={jest.fn()}
      />
    );

    expect(screen.getByText('9911223344')).toBeTruthy();
    expect(screen.queryByText('Payment Link Expired')).toBeNull();
    expect(screen.queryByTestId('pfm-submit-button')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(() => {
      expect(screen.getByText('Payment Completed')).toBeTruthy();
    });
  });
});
