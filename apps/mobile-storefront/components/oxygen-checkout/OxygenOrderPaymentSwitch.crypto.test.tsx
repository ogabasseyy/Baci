import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { trackCheckoutPaymentStarted } from '@/services/analytics';
import { OxygenOrderPaymentSwitch } from './OxygenOrderPaymentSwitch';

const mockFetchJson = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
}));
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
jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: jest.fn(() => ({
    fetchJson: mockFetchJson,
  })),
}));
jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentStarted: jest.fn(async () => undefined),
}));
jest.mock('@/components/checkout/CheckoutPaymentOverlays', () => {
  const { Pressable, Text } = require('react-native') as {
    Pressable: typeof import('react-native').Pressable;
    Text: typeof import('react-native').Text;
  };
  return {
    CheckoutPaymentOverlays: ({
      crypto,
    }: {
      crypto: {
        showCryptoSelection: boolean;
        handleCryptoConfirm: (chain: string, currency: string) => Promise<void>;
        cryptoPayment: { amount: number; reference: string } | null;
      };
    }) => {
      if (crypto.showCryptoSelection) {
        return (
          <Pressable
            accessibilityRole="button"
            onPress={() => void crypto.handleCryptoConfirm('tron', 'USDT')}
          >
            <Text>Confirm Crypto Network</Text>
          </Pressable>
        );
      }
      if (crypto.cryptoPayment) {
        return (
          <Text>{`CryptoReady:${crypto.cryptoPayment.amount}:${crypto.cryptoPayment.reference}`}</Text>
        );
      }
      return null;
    },
  };
});

describe('OxygenOrderPaymentSwitch crypto payable amount', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockFetchJson.mockResolvedValue({
      order: {
        id: '11111111-1111-4111-8111-111111111111',
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'juicyway',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
    });
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            reference: 'juicy-credited-ref',
            crypto_payment: {
              address: '0xabc',
              chain: 'tron',
              currency: 'USDT',
              amount: 150000,
              crypto_amount: '95.2',
              confirmation_time: '5 min',
              payment_id: 'pay-credited-1',
            },
          }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('initializes crypto with payableTotal on a wallet-credited saved order without triggering Amount Changed', async () => {
    render(
      <OxygenOrderPaymentSwitch
        orderId="11111111-1111-4111-8111-111111111111"
        merchantId="22222222-2222-4222-8222-222222222222"
        userId="33333333-3333-4333-8333-333333333333"
        orderNumber="ORD-401"
        total={200000}
        payableTotal={150000}
        currency="NGN"
        trackingToken="trk_saved_order_1"
        customerEmail="ada@example.test"
        customerName="Ada Lovelace"
        customerPhone="08012345678"
        onBack={jest.fn()}
      />
    );

    fireEvent.press(screen.getByRole('radio', { name: /Pay in Full/ }));
    fireEvent.press(screen.getByRole('radio', { name: /Pay with Crypto/ }));

    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', { name: /Continue to payment/i })
      );
    });

    const confirmButton = await screen.findByRole('button', {
      name: 'Confirm Crypto Network',
    });

    await act(async () => {
      fireEvent.press(confirmButton);
    });

    expect(createStorefrontCustomerApiClient).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByText('CryptoReady:150000:juicy-credited-ref')
      ).toBeTruthy()
    );
    expect(trackCheckoutPaymentStarted).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: '11111111-1111-4111-8111-111111111111',
        paymentMethod: 'juicyway',
        reference: 'juicy-credited-ref',
        value: 200000,
      })
    );
    expect(router.replace).not.toHaveBeenCalled();
  });
});
