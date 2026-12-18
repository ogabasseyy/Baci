import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { renderHook, waitFor } from '@testing-library/react-native';
import { checkReferenceSettled } from '@/components/payment-gateway/verify-order-payment-reference-settlement';
import { trackCheckoutPaymentCompletedOnce } from '@/services/analytics';
import { useSettlementCompletion } from './use-settlement-completion';

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: jest.fn(),
}));

// Proof-bound reference verification behind the settlement gate: resolved
// per test, so each completing scenario proves its verification outcome.
jest.mock(
  '@/components/payment-gateway/verify-order-payment-reference-settlement',
  () => ({
    checkReferenceSettled: jest.fn(),
  })
);

const mockTrackCompleted = jest.mocked(trackCheckoutPaymentCompletedOnce);
const mockCheckReferenceSettled = jest.mocked(checkReferenceSettled);

function trackedResponse(order: Record<string, unknown>) {
  return {
    order,
    customer: {
      name: 'Ada Buyer',
      email: 'ada@example.com',
      phone: '+2348123456789',
    },
  };
}

function mockFetchSequence(responses: Array<Record<string, unknown> | null>) {
  let calls = 0;
  global.fetch = jest.fn(async () => {
    const body = responses[Math.min(calls, responses.length - 1)];
    calls += 1;
    if (!body) {
      return new Response('{}', { status: 500 });
    }
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  return () => calls;
}

const baseParams = {
  orderId: 'order-settle-1',
  orderNumber: 'ORD-SETTLE-1',
  paymentMethod: 'juicyway',
  trackingToken: 'track-settle-1',
  pollIntervalMs: 1000,
  maxAttempts: 3,
};

describe('useSettlementCompletion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTrackCompleted.mockResolvedValue('emitted');
    // Fail closed by default: only tests that prove verification opt in.
    mockCheckReferenceSettled.mockResolvedValue({
      paid: false,
      inconclusive: true,
    });
  });

  it('completes when a pending order settles to paid on a later poll', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          subtotal: 100000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 100000,
        }),
        {
          ...trackedResponse({
            id: 'order-settle-1',
            order_number: 'ORD-SETTLE-1',
            payment_status: 'paid',
            subtotal: 100000,
            shipping_cost: 0,
            discount_amount: 0,
            total: 107500,
          }),
          items: [
            {
              id: 'line-1',
              product_id: 'prod-1',
              product_name: 'iPhone 15 Pro',
              quantity: 1,
              unit_price: 100000,
              total_price: 100000,
              product_image: null,
            },
          ],
        },
      ]);

      renderHook(() =>
        useSettlementCompletion({ ...baseParams, reference: 'JW-ONCHAIN-1' })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      expect(mockCheckReferenceSettled).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);

      // The paid row alone proves nothing: completion requires the
      // proof-bound reference verification for this exact order.
      await waitFor(() =>
        expect(mockCheckReferenceSettled).toHaveBeenCalledWith(
          'order-settle-1',
          'JW-ONCHAIN-1',
          'track-settle-1'
        )
      );
      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith({
          customerEmail: 'ada@example.com',
          customerPhone: '+2348123456789',
          items: [
            {
              product_id: 'prod-1',
              quantity: 1,
              price: 100000,
              name: 'iPhone 15 Pro',
            },
          ],
          orderId: 'order-settle-1',
          orderNumber: 'ORD-SETTLE-1',
          paymentMethod: 'juicyway',
          reference: 'JW-ONCHAIN-1',
          shipping: 0,
          subtotal: 100000,
          tax: 7500,
          value: 107500,
        })
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never consumes the durable claim on a paid row without proof', async () => {
    jest.useFakeTimers();
    try {
      const fetchCalls = mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);

      // No reference: there is nothing proof-bound to check, so the paid
      // row must keep polling instead of recording completion.
      renderHook(() => useSettlementCompletion(baseParams));
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(1000);

      expect(fetchCalls()).toBe(3);
      expect(mockCheckReferenceSettled).not.toHaveBeenCalled();
      expect(mockTrackCompleted).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps polling while verification is nonterminal, then completes on proof', async () => {
    jest.useFakeTimers();
    try {
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);
      mockCheckReferenceSettled
        .mockResolvedValueOnce({ paid: false, inconclusive: true })
        .mockResolvedValue({ paid: true });

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'paystack',
          reference: 'PSK-txn-10',
          pollIntervalMs: 1000,
          maxAttempts: 3,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      // A nonterminal verification is not a negative: no completion, and
      // the lane retries proof on the next poll instead of stopping.
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            reference: 'PSK-txn-10',
            value: 25000,
          })
        )
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('forwards the tracked order currency to the settlement completion', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 2000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 2000,
          currency: 'KES',
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({ ...baseParams, reference: 'PSK-txn-11' })
      );
      await jest.advanceTimersByTimeAsync(0);

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            currency: 'KES',
            value: 2000,
          })
        )
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('polls standard bank transfers and stops after the attempt budget', async () => {
    jest.useFakeTimers();
    try {
      const fetchCalls = mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          total: 25000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'bank_transfer',
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(5000);

      expect(fetchCalls()).toBe(3);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a slow-lane watch past the fast budget for delayed settlements', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      const pending = trackedResponse({
        id: 'order-settle-1',
        order_number: 'ORD-SETTLE-1',
        payment_status: 'pending',
        total: 25000,
      });
      const fetchCalls = mockFetchSequence([
        pending,
        pending,
        pending,
        pending,
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'bank_transfer',
          reference: 'DVA-attempt-1',
          slowPollIntervalMs: 1000,
          slowMaxAttempts: 2,
        })
      );
      // Three fast attempts, then two slow-lane attempts; settlement on
      // the fifth lookup must still record completion.
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(1000);

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            paymentMethod: 'bank_transfer',
            value: 25000,
          })
        )
      );
      expect(fetchCalls()).toBe(5);
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('polls pending CredPal orders to completion after approval', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          total: 5000,
        }),
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 5000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 5000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'credpal',
          reference: 'CP-approval-1',
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            paymentMethod: 'credpal',
            value: 5000,
          })
        )
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('forwards the route reference in a deferred pending-to-paid completion', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          total: 25000,
        }),
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'paystack',
          reference: 'PSK-txn-9',
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);

      // The polling path wins the durable claim, so the provider
      // reference must travel with it for reconciliation.
      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            paymentMethod: 'paystack',
            reference: 'PSK-txn-9',
            value: 25000,
          })
        )
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reconciles a deferred juicyway settlement with its provider reference', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          total: 575000,
        }),
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 575000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 575000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'juicyway',
          reference: 'jw-ref-1',
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);

      // On-chain detection lands after the shopper reaches success: the
      // polling path consumes the durable claim, so the Juicyway
      // reference forwarded by the crypto modal must travel with it.
      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            paymentMethod: 'juicyway',
            reference: 'jw-ref-1',
            value: 575000,
          })
        )
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never attributes a different order returned for the token', async () => {
    jest.useFakeTimers();
    try {
      mockFetchSequence([
        trackedResponse({
          id: 'order-other-9',
          order_number: 'ORD-OTHER-9',
          payment_status: 'paid',
          total: 25000,
        }),
      ]);

      renderHook(() => useSettlementCompletion(baseParams));
      await jest.advanceTimersByTimeAsync(5000);

      expect(mockTrackCompleted).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps polling juicyway past the standard budget until the provider window ends', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      // On-chain confirmation can take up to ~30 minutes: settlement at
      // attempt 25 (past the old 18-attempt budget) must still record
      // completion under juicyway's default budget.
      const responses = Array.from({ length: 24 }, () =>
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'pending',
          total: 100000,
        })
      );
      responses.push(
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 100000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 100000,
        })
      );
      const fetchCalls = mockFetchSequence(responses);

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          reference: 'JW-ONCHAIN-25',
          maxAttempts: undefined,
          pollIntervalMs: undefined,
        })
      );
      for (let attempt = 0; attempt < 24; attempt += 1) {
        await jest.advanceTimersByTimeAsync(10_000);
      }

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-settle-1',
            paymentMethod: 'juicyway',
            value: 100000,
          })
        )
      );
      expect(fetchCalls()).toBe(25);
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('skips polling entirely when disabled for terminal states', () => {
    const fetchSpy = jest.fn(async () => new Response('{}', { status: 200 }));
    global.fetch = fetchSpy as unknown as typeof fetch;

    renderHook(() =>
      useSettlementCompletion({ ...baseParams, disabled: true })
    );

    // A cancelled order can never become paid: no lookup budget is spent.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockTrackCompleted).not.toHaveBeenCalled();
  });

  it('skips the lookup for synchronous methods and missing tokens', () => {
    const fetchSpy = jest.fn(async () => new Response('{}', { status: 200 }));
    global.fetch = fetchSpy as unknown as typeof fetch;

    renderHook(() =>
      useSettlementCompletion({ ...baseParams, paymentMethod: 'wallet' })
    );
    renderHook(() =>
      useSettlementCompletion({ ...baseParams, trackingToken: undefined })
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockTrackCompleted).not.toHaveBeenCalled();
  });

  it('reschedules the polling lane after a released claim instead of stopping', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      // The order is already paid, but the first tracking attempt fails to
      // emit and releases its claim: the lane must poll again and record
      // completion on retry rather than returning as though it succeeded.
      const fetchCalls = mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);
      mockTrackCompleted
        .mockResolvedValueOnce('released')
        .mockResolvedValue('emitted');

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'bank_transfer',
          reference: 'DVA-attempt-2',
          pollIntervalMs: 1000,
          maxAttempts: 3,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1000);

      await waitFor(() => expect(mockTrackCompleted).toHaveBeenCalledTimes(2));
      expect(fetchCalls()).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops polling once another path has already recorded completion', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: true });
      const fetchCalls = mockFetchSequence([
        trackedResponse({
          id: 'order-settle-1',
          order_number: 'ORD-SETTLE-1',
          payment_status: 'paid',
          subtotal: 25000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 25000,
        }),
      ]);
      mockTrackCompleted.mockResolvedValue('already_emitted');

      renderHook(() =>
        useSettlementCompletion({
          ...baseParams,
          paymentMethod: 'bank_transfer',
          reference: 'DVA-attempt-3',
          pollIntervalMs: 1000,
          maxAttempts: 3,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(5000);

      // The conversion is safe elsewhere: no further lookups are spent.
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
      expect(fetchCalls()).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('completes legacy DVA bank_transfer when dedicated_nuban webhook paid the order under a different reference and inventory_confirmed is true', async () => {
    jest.useFakeTimers();
    try {
      // Initialized BAC-... placeholder row stays pending in transactions, so
      // checkReferenceSettled returns paid:false even after Paystack DVA paid.
      mockCheckReferenceSettled.mockResolvedValue({ paid: false });
      mockFetchSequence([
        trackedResponse({
          id: 'order-dva-1',
          order_number: 'ORD-DVA-1',
          payment_status: 'paid',
          shipping_status: 'processing',
          inventory_confirmed: true,
          subtotal: 223750,
          shipping_cost: 0,
          discount_amount: 0,
          total: 223750,
          currency: 'NGN',
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          orderId: 'order-dva-1',
          orderNumber: 'ORD-DVA-1',
          paymentMethod: 'bank_transfer',
          reference: 'BAC-DVA-PLACEHOLDER',
          trackingToken: 'track-dva-1',
          pollIntervalMs: 1000,
          maxAttempts: 2,
        })
      );
      await jest.advanceTimersByTimeAsync(0);

      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-dva-1',
            orderNumber: 'ORD-DVA-1',
            paymentMethod: 'bank_transfer',
            reference: 'BAC-DVA-PLACEHOLDER',
            value: 223750,
          })
        )
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('completes delayed credit_direct confirmation when tracked order reaches bnpl_approved with inventory_confirmed', async () => {
    jest.useFakeTimers();
    try {
      mockFetchSequence([
        trackedResponse({
          id: 'order-cd-1',
          order_number: 'ORD-CD-1',
          payment_status: 'bnpl_approved',
          shipping_status: 'pending',
          inventory_confirmed: false,
          subtotal: 300000,
          shipping_cost: 25000,
          discount_amount: 0,
          total: 325000,
          currency: 'NGN',
        }),
        trackedResponse({
          id: 'order-cd-1',
          order_number: 'ORD-CD-1',
          payment_status: 'bnpl_approved',
          shipping_status: 'pending',
          inventory_confirmed: true,
          subtotal: 300000,
          shipping_cost: 25000,
          discount_amount: 0,
          total: 325000,
          currency: 'NGN',
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          orderId: 'order-cd-1',
          orderNumber: 'ORD-CD-1',
          paymentMethod: 'credit_direct',
          trackingToken: 'track-cd-1',
          pollIntervalMs: 1000,
          maxAttempts: 3,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(mockTrackCompleted).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1000);
      await waitFor(() =>
        expect(mockTrackCompleted).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: 'order-cd-1',
            orderNumber: 'ORD-CD-1',
            paymentMethod: 'credit_direct',
            value: 325000,
          })
        )
      );
      expect(mockTrackCompleted).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not complete a shipping-cancelled paid row or an unconfirmed bank-card-offer row via tracked fallback', async () => {
    jest.useFakeTimers();
    try {
      mockCheckReferenceSettled.mockResolvedValue({ paid: false });
      mockFetchSequence([
        trackedResponse({
          id: 'order-cancelled-1',
          order_number: 'ORD-CANC-1',
          payment_status: 'paid',
          shipping_status: 'cancelled',
          inventory_confirmed: true,
          subtotal: 50000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 50000,
        }),
      ]);

      renderHook(() =>
        useSettlementCompletion({
          orderId: 'order-cancelled-1',
          orderNumber: 'ORD-CANC-1',
          paymentMethod: 'bank_transfer',
          reference: 'BAC-CANCELLED-1',
          trackingToken: 'track-canc-1',
          pollIntervalMs: 1000,
          maxAttempts: 2,
          slowMaxAttempts: 0,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(1000);
      expect(mockTrackCompleted).not.toHaveBeenCalled();

      mockFetchSequence([
        trackedResponse({
          id: 'order-bco-1',
          order_number: 'ORD-BCO-1',
          payment_status: 'paid',
          shipping_status: 'processing',
          inventory_confirmed: true,
          subtotal: 50000,
          shipping_cost: 0,
          discount_amount: 0,
          total: 50000,
        }),
      ]);
      renderHook(() =>
        useSettlementCompletion({
          orderId: 'order-bco-1',
          orderNumber: 'ORD-BCO-1',
          paymentMethod: 'paystack',
          reference: 'BCO-00000000-0000-4000-8000-000000000001-123456',
          trackingToken: 'track-bco-1',
          pollIntervalMs: 1000,
          maxAttempts: 2,
          slowMaxAttempts: 0,
        })
      );
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(1000);
      expect(mockTrackCompleted).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
