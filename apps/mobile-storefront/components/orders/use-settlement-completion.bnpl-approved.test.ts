import { describe, expect, it, jest } from '@jest/globals';
import { renderHook, waitFor } from '@testing-library/react-native';

const mockTrackCompleted = jest.fn(async () => 'claimed');
const mockCheckReferenceSettled = jest.fn();

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: (
    ...args: Parameters<typeof mockTrackCompleted>
  ) => mockTrackCompleted(...args),
}));

jest.mock(
  '@/components/payment-gateway/verify-order-payment-reference-settlement',
  () => ({
    checkReferenceSettled: (...args: unknown[]) =>
      mockCheckReferenceSettled(...args),
  })
);

import { useSettlementCompletion } from './use-settlement-completion';

function mockTrackedResponse(order: Record<string, unknown>) {
  global.fetch = jest.fn(
    async () =>
      new Response(JSON.stringify({ items: [], order }), { status: 200 })
  ) as unknown as typeof fetch;
}

describe('useSettlementCompletion bnpl_approved support', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('completes immediately when credit_direct reaches bnpl_approved with confirmed inventory', async () => {
    const onPaymentConfirmed = jest.fn();
    mockTrackedResponse({
      currency: 'NGN',
      id: 'order-cd-approved',
      inventory_confirmed: true,
      order_number: 'ORD-CD-2',
      payment_method: 'credit_direct',
      payment_status: 'bnpl_approved',
      shipping_status: 'pending',
      total: 150000,
    });

    renderHook(() =>
      useSettlementCompletion({
        maxAttempts: 1,
        onPaymentConfirmed,
        orderId: 'order-cd-approved',
        orderNumber: 'ORD-CD-2',
        paymentMethod: 'credit_direct',
        pollIntervalMs: 1000,
        slowMaxAttempts: 0,
        trackingToken: 'tok-cd-2',
      })
    );

    await waitFor(() =>
      expect(mockTrackCompleted).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'order-cd-approved',
          orderNumber: 'ORD-CD-2',
          paymentMethod: 'credit_direct',
          value: 150000,
        })
      )
    );
    expect(onPaymentConfirmed).toHaveBeenCalledWith({
      orderId: 'order-cd-approved',
      trackingToken: 'tok-cd-2',
    });
  });

  it('withholds payment_completed when bnpl_approved order is cancelled or lacks inventory proof', async () => {
    jest.useFakeTimers();
    try {
      const onPaymentConfirmed = jest.fn();
      mockTrackedResponse({
        currency: 'NGN',
        id: 'order-cd-cancelled',
        inventory_confirmed: true,
        order_number: 'ORD-CD-3',
        payment_status: 'bnpl_approved',
        shipping_status: 'cancelled',
        total: 150000,
      });

      renderHook(() =>
        useSettlementCompletion({
          maxAttempts: 1,
          onPaymentConfirmed,
          orderId: 'order-cd-cancelled',
          orderNumber: 'ORD-CD-3',
          paymentMethod: 'credit_direct',
          pollIntervalMs: 1000,
          slowMaxAttempts: 0,
          trackingToken: 'tok-cd-3',
        })
      );

      await jest.advanceTimersByTimeAsync(0);
      expect(onPaymentConfirmed).not.toHaveBeenCalled();
      expect(mockTrackCompleted).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
