// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontOrderData } from './fetch-storefront-order';
import { useOrderSuccessPaymentCompleted } from './use-order-success-payment-completed';

function makeOrder(
  overrides: Partial<StorefrontOrderData> = {}
): StorefrontOrderData {
  return {
    id: 'order-synth-1',
    order_number: 'ORD-SYNTH-1',
    currency: 'NGN',
    customer_email: 'buyer@example.com',
    customer_name: 'Ada Buyer',
    customer_phone: '+2348012345678',
    tracking_token: 'secret-track-token',
    items: [
      {
        id: 'item-1',
        product_name: 'Synthetic Phone',
        price: 286804.78,
        quantity: 1,
      },
    ],
    subtotal: 286804.78,
    shipping_cost: 0,
    total: 286804.78,
    payment_status: 'paid',
    payment_method: 'card',
    shipping_status: 'processing',
    inventory_confirmed: true,
    source: 'online_store',
    ...overrides,
  };
}

describe('useOrderSuccessPaymentCompleted (synthetic payment validation)', () => {
  beforeEach(() => {
    vi.resetModules();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('emits payment_completed once for a confirmed paid order, preserves contract without PII/secrets, and deduplicates retries and reloads', async () => {
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);

    const { useOrderSuccessPaymentCompleted: hook } = await import(
      './use-order-success-payment-completed'
    );

    const paidOrder = makeOrder({
      id: 'order-cd-delayed',
      order_number: 'ORD-CD-1',
      payment_method: 'credit_direct',
      total: 71530.5,
    });

    const { rerender, unmount } = renderHook(
      ({ order }: { order: StorefrontOrderData | null }) =>
        hook({
          checkoutType: 'credit_direct',
          hasBnplReferenceProof: false,
          order,
          orderId: 'order-cd-delayed',
          referenceParam: 'cd-tx-123',
        }),
      { initialProps: { order: paidOrder } }
    );

    expect(sink).toHaveBeenCalledTimes(1);
    const [eventName, payload, sinkOptions] = sink.mock.calls[0] ?? [];
    expect(eventName).toBe('payment_completed');
    expect(sinkOptions).toEqual({ sendInstantly: true });
    expect(payload).toMatchObject({
      app_surface: 'web',
      channel: 'web',
      checkout_flow: 'storefront',
      currency: 'NGN',
      event_version: 1,
      order_id: 'order-cd-delayed',
      order_number: 'ORD-CD-1',
      payment_intent: 'installments',
      payment_method: 'credit_direct',
      payment_status: 'paid',
      reference: 'cd-tx-123',
      source: 'web_checkout',
      total: 71530.5,
      value: 71530.5,
    });

    // Privacy invariant: customer PII and tracking secrets must never appear.
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('buyer@example.com');
    expect(serialized).not.toContain('+2348012345678');
    expect(serialized).not.toContain('Ada Buyer');
    expect(serialized).not.toContain('secret-track-token');

    // Rerender retry must not duplicate.
    rerender({ order: { ...paidOrder } });
    expect(sink).toHaveBeenCalledTimes(1);
    unmount();

    // Reload in same browser session must not duplicate.
    vi.resetModules();
    const reloadedClient = await import('@/lib/posthog/capture-client-event');
    const reloadedSink = vi.fn();
    reloadedClient.connectClientEventSink(reloadedSink);
    const { useOrderSuccessPaymentCompleted: reloadedHook } = await import(
      './use-order-success-payment-completed'
    );
    renderHook(() =>
      reloadedHook({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: paidOrder,
        orderId: 'order-cd-delayed',
        referenceParam: 'cd-tx-123',
      })
    );
    expect(reloadedSink).not.toHaveBeenCalled();
  });

  it('emits payment_completed when checkout is reopened after payment and routes to /order-success without type or reference', async () => {
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);
    const { useOrderSuccessPaymentCompleted: hook } = await import(
      './use-order-success-payment-completed'
    );

    renderHook(() =>
      hook({
        checkoutType: null,
        hasBnplReferenceProof: false,
        order: makeOrder({
          id: 'order-reopened-1',
          payment_method: 'card',
          payment_status: 'paid',
          inventory_confirmed: true,
        }),
        orderId: 'order-reopened-1',
        referenceParam: null,
      })
    );

    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        order_id: 'order-reopened-1',
        payment_method: 'card',
        payment_status: 'paid',
      }),
      { sendInstantly: true }
    );
  });

  it.each([
    [
      'unpaid proforma invoice',
      makeOrder({
        id: 'order-proforma',
        payment_method: 'invoice',
        payment_status: 'unpaid',
      }),
      'invoice',
    ],
    [
      'pending payment',
      makeOrder({ id: 'order-pending', payment_status: 'pending' }),
      'credit_direct',
    ],
    [
      'bnpl_approved before paid settlement',
      makeOrder({ id: 'order-approved', payment_status: 'bnpl_approved' }),
      'credit_direct',
    ],
    [
      'failed payment',
      makeOrder({ id: 'order-failed', payment_status: 'failed' }),
      'card',
    ],
    [
      'cancelled payment',
      makeOrder({ id: 'order-cancelled', payment_status: 'cancelled' }),
      'card',
    ],
    [
      'shipping-cancelled paid order (reconciliation)',
      makeOrder({
        id: 'order-ship-cancelled',
        payment_status: 'paid',
        shipping_status: 'cancelled',
      }),
      'card',
    ],
    [
      'refunded order',
      makeOrder({ id: 'order-refunded', payment_status: 'refunded' }),
      'card',
    ],
    [
      'partially paid order',
      makeOrder({ id: 'order-partial', payment_status: 'partially_paid' }),
      'invoice',
    ],
    [
      'paid row without inventory confirmation',
      makeOrder({
        id: 'order-unconfirmed-inv',
        payment_status: 'paid',
        inventory_confirmed: false,
      }),
      'card',
    ],
    [
      'physical/manual POS order',
      makeOrder({
        id: 'order-pos',
        source: 'physical',
        payment_status: 'paid',
      }),
      null,
    ],
    ...['facebook', 'tiktok', 'jumia', 'jiji', 'konga', 'staff_entry'].map(
      (source): [string, StorefrontOrderData, null] => [
        `a manually recorded ${source} order`,
        makeOrder({
          id: `order-manual-${source}`,
          source: `  ${source.toUpperCase()}  `,
        }),
        null,
      ]
    ),
    [
      'imported external order',
      makeOrder({
        id: 'order-import',
        import_job_id: 'job-1',
        payment_status: 'paid',
      }),
      null,
    ],
  ])('does not emit payment_completed for %s', async (_label, order, checkoutType) => {
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);
    const { useOrderSuccessPaymentCompleted: hook } = await import(
      './use-order-success-payment-completed'
    );

    renderHook(() =>
      hook({
        checkoutType,
        hasBnplReferenceProof: false,
        order,
        orderId: order.id,
        referenceParam: null,
      })
    );

    expect(sink).not.toHaveBeenCalled();
  });

  it('suppresses web emission inside native BNPL WebView so native owns attribution', () => {
    (window as { ReactNativeWebView?: unknown }).ReactNativeWebView = {
      postMessage: vi.fn(),
    };
    const spy = vi.spyOn(window.sessionStorage, 'setItem');
    renderHook(() =>
      useOrderSuccessPaymentCompleted({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: makeOrder({ id: 'order-native-webview' }),
        orderId: 'order-native-webview',
        referenceParam: null,
      })
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('suppresses web emission when attribution=native is present from external browser handoff', async () => {
    window.history.replaceState(
      {},
      '',
      '/ogabassey/order-success?orderId=order-native-handoff&attribution=native'
    );
    const clientModule = await import('@/lib/posthog/capture-client-event');
    const sink = vi.fn();
    clientModule.connectClientEventSink(sink);
    const { useOrderSuccessPaymentCompleted: hook } = await import(
      './use-order-success-payment-completed'
    );
    renderHook(() =>
      hook({
        checkoutType: 'credit_direct',
        hasBnplReferenceProof: false,
        order: makeOrder({ id: 'order-native-handoff' }),
        orderId: 'order-native-handoff',
        referenceParam: null,
      })
    );
    expect(sink).not.toHaveBeenCalled();
    expect(
      window.sessionStorage.getItem(
        'baci:bnpl-native-attribution:order-native-handoff'
      )
    ).toBe('1');
    window.history.replaceState({}, '', '/');
  });
});
