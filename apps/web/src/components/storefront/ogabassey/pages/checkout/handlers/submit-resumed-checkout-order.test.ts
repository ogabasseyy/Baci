import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-toast', () => ({
  toast: vi.fn(),
}));
vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: vi.fn(),
}));
vi.mock('../hooks/guard-oxygen-order-submission', () => ({
  guardOxygenOrderSubmission: vi.fn(async () => false),
}));
vi.mock('./continue-checkout-payment', () => ({
  continueCheckoutPayment: vi.fn(async () => undefined),
}));
vi.mock('../capture-checkout-payment-started', () => ({
  captureCheckoutPaymentStarted: vi.fn(),
}));

import { toast } from '@/hooks/use-toast';
import { fetchWithCsrf } from '@/lib/api-client';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CheckoutOrderSubmissionContext } from '../hooks/checkout-order-submission-types';
import type { ResumedOrder } from '../types';
import { continueCheckoutPayment } from './continue-checkout-payment';
import { submitResumedCheckoutOrder } from './submit-resumed-checkout-order';

function makeContext(
  overrides: {
    method?: string;
    walletUsed?: number;
    payWithWallet?: boolean;
    companyName?: string;
    dueDays?: number;
  } = {}
) {
  const releaseSubmission = vi.fn();
  const context = {
    account: { waitForResolvedCustomerAuth: vi.fn(async () => null) },
    cart: {
      checkoutCart: [],
      cart: [],
      clearCart: vi.fn(),
    },
    contact: {
      firstName: 'Ada',
      lastName: 'Lovelace',
      customerEmail: 'ada@example.test',
      customerPhone: '08012345678',
    },
    delivery: {
      newAddressStreet: '',
      newAddressCity: '',
      newAddressState: '',
      merchantCountry: 'NG',
    },
    merchant: {
      id: 'merchant-1',
      slug: 'ogabassey',
    } as MerchantData,
    navigation: {
      pushSuccessRoute: vi.fn(),
      getHref: (path: string) => path,
    },
    order: {
      walletFundedTransfer: false,
      setDvaData: vi.fn(),
      setIsInitializingDva: vi.fn(),
      setPendingCryptoOrder: vi.fn(),
      setShowCryptoSelector: vi.fn(),
      setCryptoPaymentData: vi.fn(),
      clearPending: vi.fn(),
      clearCheckoutSession: vi.fn(),
      setOrderCreated: vi.fn(),
    },
    payment: {
      currencyCode: 'NGN',
      session: {
        method: overrides.method ?? 'invoice',
        wallet: {
          payWithWallet: overrides.payWithWallet ?? false,
          amountUsed: overrides.walletUsed ?? 0,
        },
        redvault: { setStatus: vi.fn() },
        invoice: {
          companyName: overrides.companyName,
          dueDays: overrides.dueDays,
        },
        payForMe: { details: { name: 'Payer', contact: '', note: '' } },
      },
    },
    processing: {
      releaseSubmission,
      setIsProcessing: vi.fn(),
      isOrderInFlightRef: { current: false },
    },
    redvault: { setStatus: vi.fn() },
    resumed: { trackingToken: 'trk-1' },
    wallet: { setBalance: vi.fn() },
  };
  return {
    context: context as unknown as CheckoutOrderSubmissionContext & {
      merchant: MerchantData;
    },
    releaseSubmission,
  };
}

const resumedOrder: ResumedOrder = {
  id: 'order-1',
  short_id: 'ORD-1',
  tracking_token: 'trk-1',
  customer_email: 'ada@example.test',
  customer_name: 'Ada Lovelace',
  customer_phone: '08012345678',
  currency: 'NGN',
  total: 150000,
  shipping_address: {
    address: '12 Adeola Odeku',
    city: 'Lagos',
    state: 'LA',
  },
  items: [
    {
      product_id: 'prod-1',
      product_name: 'iPhone 16',
      quantity: 1,
      price: 150000,
    },
  ],
} as ResumedOrder;

describe('submitResumedCheckoutOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects wallet credit redemption when switching payment methods on a resumed order', async () => {
    const { context, releaseSubmission } = makeContext({
      method: 'paystack',
      payWithWallet: true,
    });

    await submitResumedCheckoutOrder(context, resumedOrder);

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Wallet credit unavailable here' })
    );
    expect(releaseSubmission).toHaveBeenCalledTimes(1);
    expect(fetchWithCsrf).not.toHaveBeenCalled();
  });

  it('forwards invoice company/dueDays to /api/orders/reuse and dispatches payment with reused order', async () => {
    const { context } = makeContext({
      method: 'invoice',
      companyName: 'Acme Ltd',
      dueDays: 14,
    });
    vi.mocked(fetchWithCsrf).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          order: {
            id: 'order-1',
            order_number: 'ORD-1',
            currency: 'NGN',
            total: 150000,
          },
        }),
        { status: 200 }
      )
    );

    await submitResumedCheckoutOrder(context, resumedOrder);

    expect(fetchWithCsrf).toHaveBeenCalledWith(
      '/api/orders/reuse',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          order_id: 'order-1',
          merchant_id: 'merchant-1',
          tracking_token: 'trk-1',
          customer_email: 'ada@example.test',
          payment_method: 'invoice',
          billing_company_name: 'Acme Ltd',
          invoice_due_days: 14,
        }),
      })
    );
    expect(continueCheckoutPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'invoice',
        amountDueToGateway: 150000,
        wallet: null,
      })
    );
  });
});
