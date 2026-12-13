import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { router } from 'expo-router';
import { initializeGatewayAndRoute } from '@/components/checkout/checkout-payment-initialize';
import { startWalletFundedBankTransferCheckout } from '@/components/checkout/checkout-wallet-funded-bank-transfer';
import { initializeKlumpAndRoute } from '@/components/checkout/initialize-klump-and-route';
import { trackCheckoutPaymentStarted } from '@/services/analytics';
import type { OrderDetails } from './OrderDetailsScreen.types';
import {
  getOrderPaymentResumeInfo,
  resumeOrderPayment,
} from './order-payment-resume';

jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
  },
}));

jest.mock('@/components/checkout/checkout-payment-initialize', () => ({
  initializeGatewayAndRoute: jest.fn(),
}));

jest.mock('@/components/checkout/checkout-wallet-funded-bank-transfer', () => ({
  startWalletFundedBankTransferCheckout: jest.fn(),
}));

jest.mock('@/components/checkout/initialize-klump-and-route', () => ({
  initializeKlumpAndRoute: jest.fn(),
}));

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentStarted: jest.fn(),
}));

const mockRouterPush = jest.mocked(router.push);
const mockInitializeGatewayAndRoute = jest.mocked(initializeGatewayAndRoute);
const mockStartWalletFunded = jest.mocked(
  startWalletFundedBankTransferCheckout
);
const mockInitializeKlump = jest.mocked(initializeKlumpAndRoute);
const mockTrackPaymentStarted = jest.mocked(trackCheckoutPaymentStarted);

const baseOrder: OrderDetails = {
  id: '296667b4-f3d5-430a-b13d-6574770b31a6',
  customer_id: 'cust-1',
  merchant_id: 'merchant-1',
  customer_email: 'princejackson929@gmail.com',
  customer_name: 'Prince Davis',
  customer_phone: '+2347054591055',
  currency: 'NGN',
  delivery_method: 'pickup_station',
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
  cancelled_at: null,
  shipping_address: {
    name: 'Prince Davis',
    phone: '+2347054591055',
    address: 'Presbyterian Drive, Nyanghasa, Atimbo.',
    city: 'Calabar',
    state: 'Cross River',
  },
  tracking_token: '5ac58906-7062-4aa8-abf8-820dbcb7',
  shipping_provider: 'GIGL',
  items: [],
};

describe('order-payment-resume', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInitializeGatewayAndRoute.mockResolvedValue(undefined);
    mockInitializeKlump.mockResolvedValue(undefined);
    mockStartWalletFunded.mockResolvedValue(null);
    mockTrackPaymentStarted.mockResolvedValue(undefined);
  });

  describe('getOrderPaymentResumeInfo', () => {
    it('returns Credit Direct resume info for bnpl_pending orders', () => {
      expect(getOrderPaymentResumeInfo(baseOrder)).toMatchObject({
        method: 'credit_direct',
        statusKey: 'awaiting_payment',
        payableAmount: 523250,
        title: 'Complete your payment',
        buttonLabel: 'Continue Credit Direct Payment',
      });
    });

    it('returns retry copy for failed Paystack orders', () => {
      expect(
        getOrderPaymentResumeInfo({
          ...baseOrder,
          payment_method: 'paystack',
          payment_status: 'failed',
        })
      ).toMatchObject({
        method: 'paystack',
        statusKey: 'payment_failed',
        title: 'Retry your payment',
        buttonLabel: 'Retry Payment',
      });
    });

    it('returns bank transfer resume copy for unpaid bank transfers', () => {
      expect(
        getOrderPaymentResumeInfo({
          ...baseOrder,
          payment_method: 'bank_transfer',
          payment_status: 'unpaid',
        })
      ).toMatchObject({
        method: 'bank_transfer',
        buttonLabel: 'View Transfer Details & Pay',
      });
    });

    it('subtracts prior wallet credit when computing remaining payable balance', () => {
      expect(
        getOrderPaymentResumeInfo({
          ...baseOrder,
          payment_method: 'paystack',
          payment_status: 'partially_paid',
          total: 100000,
          wallet_amount_used: 25000,
        })
      ).toMatchObject({
        payableAmount: 75000,
      });
    });

    it.each([
      [
        'oxygen order (handled by OxygenOrderResume)',
        { payment_method: 'oxygen', payment_status: 'unpaid' },
      ],
      [
        'pay on delivery order',
        { payment_method: 'pay_on_delivery', payment_status: 'unpaid' },
      ],
      ['paid order', { payment_method: 'paystack', payment_status: 'paid' }],
      [
        'bnpl_approved order',
        { payment_method: 'credit_direct', payment_status: 'bnpl_approved' },
      ],
      [
        'cancelled payment_status',
        { payment_method: 'credit_direct', payment_status: 'cancelled' },
      ],
      ['cancelled_at timestamp', { cancelled_at: '2026-12-11T00:00:00Z' }],
      ['zero balance', { total: 0 }],
    ])('returns null for %s', (_label, overrides) => {
      expect(
        getOrderPaymentResumeInfo({
          ...baseOrder,
          ...overrides,
        })
      ).toBeNull();
    });
  });

  describe('resumeOrderPayment', () => {
    it('routes Credit Direct orders to /bnpl-checkout with order params', async () => {
      const isOrderInFlight = { current: true };
      const setIsProcessing = jest.fn();

      await resumeOrderPayment({
        order: baseOrder,
        isOrderInFlight,
        setIsProcessing,
        setPendingCryptoOrder: jest.fn(),
        setShowCryptoSelection: jest.fn(),
      });

      expect(mockRouterPush).toHaveBeenCalledWith({
        pathname: '/bnpl-checkout',
        params: expect.objectContaining({
          orderId: baseOrder.id,
          gateway: 'credit_direct',
          amount: '523250.00',
          orderTotal: '523250.00',
          customerEmail: 'princejackson929@gmail.com',
          customerName: 'Prince Davis',
          customerPhone: '+2347054591055',
          trackingToken: '5ac58906-7062-4aa8-abf8-820dbcb7',
          subtotal: '477045.46',
          shipping: '17000.00',
          tax: '34090.91',
        }),
      });
      expect(setIsProcessing).toHaveBeenCalledWith(false);
      expect(isOrderInFlight.current).toBe(false);
    });

    it('uses wallet-funded bank transfer when enabled and tracks payment start', async () => {
      mockStartWalletFunded.mockResolvedValue('intent-123');
      const isOrderInFlight = { current: true };
      const setIsProcessing = jest.fn();

      await resumeOrderPayment({
        order: {
          ...baseOrder,
          payment_method: 'bank_transfer',
          payment_status: 'unpaid',
        },
        paymentSettings: {
          paystack_enabled: true,
          wallet_paystack_dva_enabled: true,
          wallet_order_auto_debit_enabled: true,
        } as never,
        isOrderInFlight,
        setIsProcessing,
        setPendingCryptoOrder: jest.fn(),
        setShowCryptoSelection: jest.fn(),
      });

      expect(mockStartWalletFunded).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: baseOrder.id,
          orderNumber: baseOrder.order_number,
          orderTotal: baseOrder.total,
        })
      );
      expect(mockTrackPaymentStarted).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: baseOrder.id,
          paymentMethod: 'bank_transfer',
          reference: 'intent-123',
        })
      );
      expect(mockInitializeGatewayAndRoute).not.toHaveBeenCalled();
    });

    it('falls back to legacy DVA initialization when wallet-funded intent returns null', async () => {
      mockStartWalletFunded.mockResolvedValue(null);
      const isOrderInFlight = { current: true };
      const setIsProcessing = jest.fn();

      await resumeOrderPayment({
        order: {
          ...baseOrder,
          payment_method: 'bank_transfer',
          payment_status: 'unpaid',
        },
        paymentSettings: {
          paystack_enabled: true,
          wallet_paystack_dva_enabled: true,
          wallet_order_auto_debit_enabled: true,
        } as never,
        isOrderInFlight,
        setIsProcessing,
        setPendingCryptoOrder: jest.fn(),
        setShowCryptoSelection: jest.fn(),
      });

      expect(mockInitializeGatewayAndRoute).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: baseOrder.id,
          selectedPayment: 'bank_transfer',
        })
      );
      expect(isOrderInFlight.current).toBe(false);
    });

    it('initializes Paystack gateway for unpaid Paystack orders', async () => {
      const isOrderInFlight = { current: true };

      await resumeOrderPayment({
        order: {
          ...baseOrder,
          payment_method: 'paystack',
          payment_status: 'failed',
        },
        isOrderInFlight,
        setIsProcessing: jest.fn(),
        setPendingCryptoOrder: jest.fn(),
        setShowCryptoSelection: jest.fn(),
      });

      expect(mockInitializeGatewayAndRoute).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: baseOrder.id,
          selectedPayment: 'paystack',
          customerEmail: 'princejackson929@gmail.com',
        })
      );
    });

    it('initializes Klump and routes for unpaid Klump orders', async () => {
      const isOrderInFlight = { current: true };

      await resumeOrderPayment({
        order: {
          ...baseOrder,
          payment_method: 'klump',
          payment_status: 'bnpl_pending',
        },
        isOrderInFlight,
        setIsProcessing: jest.fn(),
        setPendingCryptoOrder: jest.fn(),
        setShowCryptoSelection: jest.fn(),
      });

      expect(mockInitializeKlump).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: baseOrder.id,
          payableAmount: 523250,
        })
      );
    });

    it('opens crypto selector modal for Juicyway orders', async () => {
      const setPendingCryptoOrder = jest.fn();
      const setShowCryptoSelection = jest.fn();

      await resumeOrderPayment({
        order: {
          ...baseOrder,
          payment_method: 'juicyway',
          payment_status: 'unpaid',
        },
        isOrderInFlight: { current: true },
        setIsProcessing: jest.fn(),
        setPendingCryptoOrder,
        setShowCryptoSelection,
      });

      expect(setPendingCryptoOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          customerEmail: 'princejackson929@gmail.com',
        })
      );
      expect(setShowCryptoSelection).toHaveBeenCalledWith(true);
    });

    it('throws VALIDATION_ERROR when customer email is missing', async () => {
      await expect(
        resumeOrderPayment({
          order: { ...baseOrder, customer_email: null },
          isOrderInFlight: { current: true },
          setIsProcessing: jest.fn(),
          setPendingCryptoOrder: jest.fn(),
          setShowCryptoSelection: jest.fn(),
        })
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    });
  });
});
