// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontOrderData } from './fetch-storefront-order';

function makeBnplOrder(
  overrides: Partial<StorefrontOrderData> = {}
): StorefrontOrderData {
  return {
    currency: 'NGN',
    customer_email: 'buyer@example.com',
    customer_name: 'Ada Buyer',
    customer_phone: '+2348012345678',
    id: 'order-bnpl-1',
    inventory_confirmed: true,
    items: [
      {
        id: 'item-1',
        price: 75000,
        product_name: 'BNPL Gadget',
        quantity: 1,
      },
    ],
    order_number: 'ORD-BNPL-1',
    payment_method: 'credit_direct',
    payment_status: 'bnpl_approved',
    shipping_cost: 0,
    shipping_status: 'pending',
    source: 'online_store',
    subtotal: 75000,
    total: 75000,
    tracking_token: 'tok-bnpl-1',
    ...overrides,
  };
}

describe('useOrderSuccessPaymentCompleted bnpl_approved support', () => {
  beforeEach(() => {
    vi.resetModules();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('emits payment_completed with payment_status paid when bnpl_approved has confirmed inventory', async () => {
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);

    const { useOrderSuccessPaymentCompleted } = await import(
      './use-order-success-payment-completed'
    );

    renderHook(() =>
      useOrderSuccessPaymentCompleted({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: makeBnplOrder(),
        orderId: 'order-bnpl-1',
        referenceParam: 'cd-tx-1',
      })
    );

    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        order_id: 'order-bnpl-1',
        payment_intent: 'installments',
        payment_method: 'credit_direct',
        payment_status: 'paid',
        reference: 'cd-tx-1',
        total: 75000,
      }),
      { sendInstantly: true }
    );
  });

  it('does not emit for bnpl_approved if cancelled or excluded source', async () => {
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);

    const { useOrderSuccessPaymentCompleted } = await import(
      './use-order-success-payment-completed'
    );

    renderHook(() =>
      useOrderSuccessPaymentCompleted({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: makeBnplOrder({
          id: 'order-bnpl-cancelled',
          shipping_status: 'cancelled',
        }),
        orderId: 'order-bnpl-cancelled',
        referenceParam: null,
      })
    );
    renderHook(() =>
      useOrderSuccessPaymentCompleted({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: makeBnplOrder({
          id: 'order-bnpl-pos',
          source: 'pos',
        }),
        orderId: 'order-bnpl-pos',
        referenceParam: null,
      })
    );
    renderHook(() =>
      useOrderSuccessPaymentCompleted({
        checkoutType: 'invoice',
        hasBnplReferenceProof: false,
        order: makeBnplOrder({
          id: 'order-paid-proforma',
          payment_method: 'invoice',
          payment_status: 'paid',
        }),
        orderId: 'order-paid-proforma',
        referenceParam: null,
      })
    );

    expect(sink).not.toHaveBeenCalled();
  });
});
