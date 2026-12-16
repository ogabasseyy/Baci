import { beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizeOrderGatewayPayment } from '@/lib/payments/finalize-order-gateway-payment';
import {
  baseArgs,
  buildSupabase,
  completion,
  richOrderRow,
} from '@/lib/payments/finalize-order-gateway-payment-fixtures';

const mocks = vi.hoisted(() => ({
  captureOrHoldRedvaultPayment: vi.fn(),
  captureServerEvent: vi.fn(),
  completeOrderGatewayPayment: vi.fn(),
  ensurePaidOrderInventoryConfirmed: vi.fn(),
  handlePaymentForCancelledOrder: vi.fn(),
  notifyNewOrder: vi.fn(),
  notifyPaymentReceived: vi.fn(),
  persistPaidOrderSideEffectRetry: vi.fn(),
  runPaidOrderSideEffects: vi.fn(),
  settleCapturedOrderPayment: vi.fn(),
  verifyAndCompleteRedvaultPayment: vi.fn(),
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));
vi.mock('@/lib/payments/complete-order-gateway-payment', () => ({
  completeOrderGatewayPayment: mocks.completeOrderGatewayPayment,
}));
vi.mock('@/lib/payments/confirm-paid-order-inventory', () => ({
  confirmPaidOrderInventoryOrRollback: mocks.ensurePaidOrderInventoryConfirmed,
}));
vi.mock('@/lib/payments/redvault-capture-hold', () => ({
  captureOrHoldRedvaultPayment: mocks.captureOrHoldRedvaultPayment,
}));
vi.mock('@/lib/payments/verify-and-complete-redvault-payment', () => ({
  verifyAndCompleteRedvaultPayment: mocks.verifyAndCompleteRedvaultPayment,
}));
vi.mock('@/lib/payments/handle-payment-for-cancelled-order', () => ({
  handlePaymentForCancelledOrder: mocks.handlePaymentForCancelledOrder,
}));
vi.mock('@/lib/expo-push', () => ({
  notifyNewOrder: mocks.notifyNewOrder,
  notifyPaymentReceived: mocks.notifyPaymentReceived,
}));
vi.mock(
  '@/lib/payments/paid-order-retry-persistence',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    persistPaidOrderSideEffectRetry: mocks.persistPaidOrderSideEffectRetry,
  })
);
vi.mock('@/lib/payments/run-paid-order-side-effects', () => ({
  runPaidOrderSideEffects: mocks.runPaidOrderSideEffects,
}));
vi.mock('@/lib/payments/settle-captured-order-payment', () => ({
  settleCapturedOrderPayment: mocks.settleCapturedOrderPayment,
}));

describe('finalizeOrderGatewayPayment server payment_completed emission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.captureServerEvent.mockResolvedValue(true);
    mocks.captureOrHoldRedvaultPayment.mockResolvedValue({
      kind: 'not_redvault',
    });
    mocks.ensurePaidOrderInventoryConfirmed.mockResolvedValue({
      kind: 'confirmed',
    });
    mocks.completeOrderGatewayPayment.mockResolvedValue(completion());
    mocks.runPaidOrderSideEffects.mockResolvedValue({
      concurrentTakeoverSteps: [],
      failedSteps: [],
      ranSteps: ['merchant_settlement'],
      skippedSteps: [],
    });
  });

  it('emits canonical payment_completed after verified paid transition and inventory confirmation', async () => {
    const outcome = await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: {
            ...richOrderRow,
            ad_tracking: { posthog_distinct_id: 'ph-gateway-anon-1' },
            payment_method: 'bank_transfer',
            source: 'online_store',
          },
        }),
        {
          gatewayResponse: {
            paid_at: '2026-12-16T08:10:00.000Z',
            status: 'success',
          },
        }
      )
    );

    expect(outcome.kind).toBe('completed');
    expect(mocks.captureServerEvent).toHaveBeenCalledTimes(1);
    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-1',
        channel: 'web',
        checkout_flow: 'storefront',
        currency: 'NGN',
        event_version: 1,
        merchant_id: 'merchant-1',
        order_id: 'order-1',
        order_number: 'ORD-260711-00NT-5',
        payment_intent: 'pay_now',
        payment_method: 'bank_transfer',
        payment_status: 'paid',
        reference: 'REF',
        source: 'web_checkout',
        total: 58290.6,
        value: 58290.6,
      }),
      'ph-gateway-anon-1',
      expect.any(String),
      new Date('2026-12-16T08:10:00.000Z')
    );

    mocks.captureServerEvent.mockClear();
    await finalizeOrderGatewayPayment(
      baseArgs(buildSupabase({ data: { ...richOrderRow, ad_tracking: null } }))
    );
    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.any(Object),
      'order:order-1',
      expect.any(String),
      expect.any(Date)
    );
  });

  it('still completes payment if PostHog telemetry fails', async () => {
    mocks.captureServerEvent.mockRejectedValueOnce(
      new Error('PostHog unreachable')
    );

    const outcome = await finalizeOrderGatewayPayment(
      baseArgs(buildSupabase({ data: richOrderRow }))
    );

    expect(outcome.kind).toBe('completed');
    expect(mocks.runPaidOrderSideEffects).toHaveBeenCalledOnce();
  });

  it('does not emit when inventory confirmation fails', async () => {
    mocks.ensurePaidOrderInventoryConfirmed.mockResolvedValueOnce({
      kind: 'inventory_failed',
      payload: { code: 'serialized_inventory_unavailable' },
      status: 409,
    });

    const outcome = await finalizeOrderGatewayPayment(
      baseArgs(buildSupabase({ data: richOrderRow }))
    );

    expect(outcome.kind).toBe('inventory_failed');
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('does not emit on webhook replay of an already-settled order or duplicate capture', async () => {
    mocks.completeOrderGatewayPayment.mockResolvedValue(
      completion({
        already_completed: true,
        order_already_paid: true,
        order_updated: false,
      })
    );

    await finalizeOrderGatewayPayment(
      baseArgs(buildSupabase({ data: richOrderRow }), {
        wonTransactionFlip: false,
      })
    );
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();

    // Duplicate capture by another transaction on already-paid order:
    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase(
          { data: richOrderRow },
          { outboxRows: [{ order_id: 'order-1', transaction_id: 'other-tx' }] }
        ),
        { wonTransactionFlip: true }
      )
    );
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('does not emit for proforma invoice, manual/POS, or cancelled orders', async () => {
    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: { ...richOrderRow, payment_method: 'invoice' },
        })
      )
    );
    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: { ...richOrderRow, source: 'pos' },
        })
      )
    );
    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: { ...richOrderRow, shipping_status: 'cancelled' },
        })
      )
    );

    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('emits on verified REDVAULT approval and skips approved duplicates', async () => {
    mocks.captureOrHoldRedvaultPayment.mockResolvedValue({
      duplicate: false,
      kind: 'captured_held',
      reason: 'provider_eligibility_evidence_unavailable',
    });
    mocks.verifyAndCompleteRedvaultPayment.mockResolvedValueOnce({
      completion: completion().completion,
      duplicate: false,
      inventoryConfirmed: true,
      kind: 'approved',
    });

    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: { ...richOrderRow, payment_method: 'uba_redvault' },
        })
      )
    );
    expect(mocks.captureServerEvent).toHaveBeenCalledTimes(1);

    mocks.captureServerEvent.mockClear();
    mocks.verifyAndCompleteRedvaultPayment.mockResolvedValueOnce({
      completion: completion().completion,
      duplicate: true,
      inventoryConfirmed: true,
      kind: 'approved',
    });

    await finalizeOrderGatewayPayment(
      baseArgs(
        buildSupabase({
          data: { ...richOrderRow, payment_method: 'uba_redvault' },
        })
      )
    );
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });
});
