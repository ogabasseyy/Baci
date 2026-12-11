import { router } from 'expo-router';
import { initializeGatewayAndRoute } from '@/components/checkout/checkout-payment-initialize';
import { initializeKlumpAndRoute } from '@/components/checkout/initialize-klump-and-route';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { switchSavedOxygenOrderPayment } from './switch-order-payment';

const mockFetchJson = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
}));
jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: jest.fn(() => ({
    fetchJson: mockFetchJson,
  })),
}));
jest.mock('@/components/checkout/checkout-payment-initialize', () => ({
  initializeGatewayAndRoute: jest.fn(async () => undefined),
}));
jest.mock('@/components/checkout/initialize-klump-and-route', () => ({
  initializeKlumpAndRoute: jest.fn(async () => undefined),
}));

const baseParams = {
  orderId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
  trackingToken: 'trk_saved_order_1',
  customerEmail: 'ada@example.test',
  customerName: 'Ada Lovelace',
  customerPhone: '08012345678',
  orderNumber: 'ORD-401',
  total: 200000,
  payableTotal: 150000,
  currency: 'NGN',
  setIsProcessing: jest.fn(),
  setPendingCryptoOrder: jest.fn(),
  setShowCryptoSelection: jest.fn(),
};

describe('switchSavedOxygenOrderPayment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchJson.mockResolvedValue({
      order: {
        id: baseParams.orderId,
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'paystack',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
    });
  });

  it('reuses the saved order via /api/orders/reuse and initializes Paystack for the residual payable amount', async () => {
    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'paystack',
    });

    expect(createStorefrontCustomerApiClient).toHaveBeenCalledTimes(1);
    expect(mockFetchJson).toHaveBeenCalledWith({
      path: '/api/orders/reuse',
      method: 'POST',
      expectedUserId: baseParams.userId,
      body: {
        order_id: baseParams.orderId,
        merchant_id: baseParams.merchantId,
        tracking_token: baseParams.trackingToken,
        customer_email: baseParams.customerEmail,
        payment_method: 'paystack',
      },
    });
    expect(initializeGatewayAndRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: baseParams.orderId,
        orderNumber: 'ORD-401',
        customerEmail: 'ada@example.test',
        customerName: 'Ada Lovelace',
        customerPhone: '08012345678',
        selectedPayment: 'paystack',
        trackingToken: 'trk_saved_order_1',
        orderResponse: expect.objectContaining({
          amountDueToGateway: 150000,
          order: expect.objectContaining({
            id: baseParams.orderId,
            total: 200000,
            currency: 'NGN',
          }),
        }),
      })
    );
  });

  it('reuses the saved order and opens Klump checkout with residual payable total', async () => {
    mockFetchJson.mockResolvedValueOnce({
      order: {
        id: baseParams.orderId,
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'klump',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
    });

    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'klump',
    });

    expect(initializeKlumpAndRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: baseParams.orderId,
        payableAmount: 150000,
        trackingToken: 'trk_saved_order_1',
      })
    );
  });

  it('opens BNPL checkout for Credit Direct without losing the saved order id', async () => {
    mockFetchJson.mockResolvedValueOnce({
      order: {
        id: baseParams.orderId,
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'credit_direct',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
    });

    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'credit_direct',
    });

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/bnpl-checkout',
      params: expect.objectContaining({
        orderId: baseParams.orderId,
        gateway: 'credit_direct',
        amount: '150000.00',
        orderTotal: '200000.00',
        trackingToken: 'trk_saved_order_1',
      }),
    });
  });

  it('persists proforma invoice metadata on reuse and routes to order-success', async () => {
    mockFetchJson.mockResolvedValueOnce({
      order: {
        id: baseParams.orderId,
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'invoice',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
    });

    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'invoice',
      billingCompanyName: 'Acme Robotics Ltd',
      invoiceDueDays: 14,
    });

    expect(mockFetchJson).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          payment_method: 'invoice',
          billing_company_name: 'Acme Robotics Ltd',
          invoice_due_days: 14,
        }),
      })
    );
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/order-success',
      params: {
        orderId: baseParams.orderId,
        orderNumber: 'ORD-401',
        paymentMethod: 'invoice',
        trackingToken: 'trk_saved_order_1',
      },
    });
  });

  it('reuses the saved order for Pay for Me (server DVA + email lifecycle) and routes to order-success', async () => {
    mockFetchJson.mockResolvedValueOnce({
      order: {
        id: baseParams.orderId,
        order_number: 'ORD-401',
        tracking_token: 'trk_saved_order_1',
        total: 200000,
        currency: 'NGN',
        payment_method: 'payforme',
        payment_status: 'unpaid',
        shipping_status: 'pending',
        virtual_account: {
          account_name: 'Ada Lovelace',
          account_number: '9988776655',
          bank_name: 'Wema Bank',
        },
      },
    });

    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'payforme',
    });

    expect(mockFetchJson).toHaveBeenCalledWith({
      path: '/api/orders/reuse',
      method: 'POST',
      expectedUserId: baseParams.userId,
      body: {
        order_id: baseParams.orderId,
        merchant_id: baseParams.merchantId,
        tracking_token: baseParams.trackingToken,
        customer_email: baseParams.customerEmail,
        payment_method: 'payforme',
      },
    });
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/order-success',
      params: {
        orderId: baseParams.orderId,
        orderNumber: 'ORD-401',
        paymentMethod: 'payforme',
        trackingToken: 'trk_saved_order_1',
      },
    });
  });

  it('queues Juicyway crypto selection on the saved order', async () => {
    await switchSavedOxygenOrderPayment({
      ...baseParams,
      selectedPayment: 'juicyway',
    });

    expect(baseParams.setPendingCryptoOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        customerEmail: 'ada@example.test',
        trackingToken: 'trk_saved_order_1',
        order: expect.objectContaining({ id: baseParams.orderId }),
      })
    );
    expect(baseParams.setShowCryptoSelection).toHaveBeenCalledWith(true);
  });

  it('fails closed without calling /api/orders/reuse when trackingToken is missing', async () => {
    await expect(
      switchSavedOxygenOrderPayment({
        ...baseParams,
        trackingToken: undefined,
        selectedPayment: 'paystack',
      })
    ).rejects.toThrow('Open this order from your order history');
    expect(mockFetchJson).not.toHaveBeenCalled();
  });
});
