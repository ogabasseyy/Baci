import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureBnplPaymentFailed } from '../capture-bnpl-payment-failed';
import { captureBnplPaymentStarted } from '../capture-bnpl-payment-started';
import { captureCreditDirectInitFailed } from '../capture-credit-direct-init-failed';
import { handlePlaceOrder } from './place-order';

vi.mock('@/hooks/use-toast', () => ({
  toast: vi.fn(),
}));

vi.mock('@/lib/credpal', () => ({
  openCredPalCheckout: vi.fn(),
}));

vi.mock('@/lib/credit-direct-client', () => ({
  openCreditDirectCheckout: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, init),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(() => ({
    auth: {
      signUp: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
  })),
}));

vi.mock('../capture-bnpl-payment-started', () => ({
  captureBnplPaymentStarted: vi.fn(),
}));
vi.mock('../capture-bnpl-payment-failed', () => ({
  captureBnplPaymentFailed: vi.fn(),
}));
vi.mock('../capture-credit-direct-init-failed', () => ({
  captureCreditDirectInitFailed: vi.fn(),
}));

import { buildOpts, mockFetch } from './place-order.test-helpers';

global.fetch = mockFetch;

describe('handlePlaceOrder Credit Direct telemetry', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    mockFetch.mockReset();
    window.sessionStorage.clear();
  });

  it('emits init-failure telemetry without unmatched payment_failed when setup fails before onPopup', async () => {
    const { openCreditDirectCheckout } = await import(
      '@/lib/credit-direct-client'
    );
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        order: { id: 'order-cd', tracking_token: 'track-cd' },
        wallet: null,
        amountDueToGateway: 12000,
      }),
    });

    const opts = buildOpts({ paymentMethod: 'credit_direct' });
    await handlePlaceOrder(opts);
    const callArgs = vi.mocked(openCreditDirectCheckout).mock.calls[0]?.[0];

    callArgs?.onError('Failed to load Credit Direct script');

    expect(captureCreditDirectInitFailed).toHaveBeenCalledWith({
      amount: 12000,
      currency: 'NGN',
      merchantSlug: 'test-store',
      orderId: 'order-cd',
      reason: 'Failed to load Credit Direct script',
      source: 'place_order_checkout',
    });
    expect(captureBnplPaymentStarted).not.toHaveBeenCalled();
    expect(captureBnplPaymentFailed).not.toHaveBeenCalled();
  });

  it('emits payment_started on popup and pairs payment_failed when an error occurs afterwards', async () => {
    const { openCreditDirectCheckout } = await import(
      '@/lib/credit-direct-client'
    );
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          order: { id: 'order-cd', tracking_token: 'track-cd' },
          wallet: null,
          amountDueToGateway: 12000,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      });

    const opts = buildOpts({ paymentMethod: 'credit_direct' });
    await handlePlaceOrder(opts);
    const callArgs = vi.mocked(openCreditDirectCheckout).mock.calls[0]?.[0];

    await callArgs?.onPopup?.({
      checkoutTransactionId: 'cd-popup-1',
      sessionId: 'signed-session-1',
    });
    callArgs?.onError('Provider popup crashed');

    expect(captureBnplPaymentStarted).toHaveBeenCalledWith({
      currency: 'NGN',
      orderId: 'order-cd',
      paymentMethod: 'credit_direct',
      reference: 'cd-popup-1',
      value: 12000,
    });
    expect(captureBnplPaymentFailed).toHaveBeenCalledWith({
      currency: 'NGN',
      orderId: 'order-cd',
      paymentMethod: 'credit_direct',
      reason: 'credit_direct_error',
      reference: 'cd-popup-1',
      value: 12000,
    });
    expect(captureCreditDirectInitFailed).not.toHaveBeenCalled();
  });

  it('prefers canonical order total and order_number when persisted order metadata is present', async () => {
    const { openCreditDirectCheckout } = await import(
      '@/lib/credit-direct-client'
    );
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          order: {
            id: 'order-cd',
            order_number: 'ORD-500',
            total: 5000,
            currency: 'NGN',
            tracking_token: 'track-cd',
          },
          wallet: null,
          amountDueToGateway: 5000,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      });

    const opts = buildOpts({ paymentMethod: 'credit_direct', total: 9000 });
    await handlePlaceOrder(opts);
    const callArgs = vi.mocked(openCreditDirectCheckout).mock.calls[0]?.[0];

    await callArgs?.onPopup?.({
      checkoutTransactionId: 'cd-popup-2',
      sessionId: 'signed-session-2',
    });
    callArgs?.onError('Provider rejected');

    expect(captureBnplPaymentStarted).toHaveBeenCalledWith({
      currency: 'NGN',
      orderId: 'order-cd',
      orderNumber: 'ORD-500',
      paymentMethod: 'credit_direct',
      reference: 'cd-popup-2',
      value: 5000,
    });
    expect(captureBnplPaymentFailed).toHaveBeenCalledWith({
      currency: 'NGN',
      orderId: 'order-cd',
      orderNumber: 'ORD-500',
      paymentMethod: 'credit_direct',
      reason: 'credit_direct_error',
      reference: 'cd-popup-2',
      value: 5000,
    });
  });

  it('forwards script-load diagnostics into init-failed telemetry on direct checkout', async () => {
    const { openCreditDirectCheckout } = await import(
      '@/lib/credit-direct-client'
    );
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        order: { id: 'order-cd', tracking_token: 'track-cd' },
        wallet: null,
        amountDueToGateway: 12000,
      }),
    });

    const opts = buildOpts({ paymentMethod: 'credit_direct' });
    await handlePlaceOrder(opts);
    const callArgs = vi.mocked(openCreditDirectCheckout).mock.calls[0]?.[0];

    callArgs?.onFailureDetails?.({
      attemptCount: 3,
      elapsedMs: 2600,
      isOnline: false,
    });
    callArgs?.onError('Failed to load Credit Direct script');

    expect(captureCreditDirectInitFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptCount: 3,
        elapsedMs: 2600,
        isOnline: false,
        reason: 'Failed to load Credit Direct script',
        source: 'place_order_checkout',
      })
    );
  });
});
