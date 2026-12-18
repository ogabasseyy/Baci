// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { captureCheckoutPaymentCompleted } from '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed';
import {
  fetchStorefrontOrderData,
  type StorefrontOrderData,
} from './fetch-storefront-order';
import { useOrderSuccessPaymentCompleted } from './use-order-success-payment-completed';

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed',
  () => ({ captureCheckoutPaymentCompleted: vi.fn() })
);
vi.mock('./fetch-storefront-order', () => ({
  fetchStorefrontOrderData: vi.fn(),
}));

const fetchOrder = vi.mocked(fetchStorefrontOrderData);
const initialOrder: StorefrontOrderData = {
  id: 'order-1',
  order_number: 'BAC-1',
  items: [],
  subtotal: 20000,
  shipping_cost: 0,
  total: 20000,
  payment_status: 'paid',
  payment_method: 'credit_direct',
  inventory_confirmed: false,
  source: 'online_store',
};

function input(
  overrides: Partial<Parameters<typeof useOrderSuccessPaymentCompleted>[0]> = {}
) {
  return {
    checkoutType: 'credit_direct',
    hasBnplReferenceProof: false,
    lookup: {
      lookupEmail: 'buyer@example.test',
      merchantSlug: 'test-store',
      orderToken: null,
    },
    order: initialOrder,
    orderId: initialOrder.id,
    referenceParam: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

it('retries proof for a reopened paid order and captures once after confirmation', async () => {
  fetchOrder
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(initialOrder)
    .mockResolvedValueOnce({ ...initialOrder, inventory_confirmed: true });
  renderHook(() =>
    useOrderSuccessPaymentCompleted(input({ checkoutType: null }))
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(fetchOrder).toHaveBeenCalledTimes(2);
  expect(captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
  expect(fetchOrder).toHaveBeenCalledWith(
    'order-1',
    'test-store',
    null,
    'buyer@example.test',
    expect.any(AbortSignal)
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(100_000);
  });
  expect(fetchOrder).toHaveBeenCalledTimes(3);
  expect(captureCheckoutPaymentCompleted).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      orderId: 'order-1',
      paymentMethod: 'credit_direct',
    })
  );
});

it('never captures when the refreshed order is explicitly ineligible', async () => {
  fetchOrder.mockResolvedValue({
    ...initialOrder,
    inventory_confirmed: true,
    source: 'physical',
  });
  renderHook(() => useOrderSuccessPaymentCompleted(input()));

  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(fetchOrder).toHaveBeenCalledTimes(1);
  expect(captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
});

it('caps retries when inventory proof stays unavailable', async () => {
  fetchOrder.mockResolvedValue(null);
  renderHook(() => useOrderSuccessPaymentCompleted(input()));

  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(fetchOrder).toHaveBeenCalledTimes(12);
  expect(captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
});

it('ignores a stale lookup after the order identity changes', async () => {
  let respond: (order: StorefrontOrderData) => void = () => {
    throw new Error('Expected a pending lookup');
  };
  fetchOrder.mockImplementation(
    () =>
      new Promise((resolve) => {
        respond = resolve;
      })
  );
  const { rerender } = renderHook(
    (orderId: string) => useOrderSuccessPaymentCompleted(input({ orderId })),
    { initialProps: 'order-1' }
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_000);
  });
  const signal = fetchOrder.mock.calls[0]?.[4];
  expect(signal?.aborted).toBe(false);
  rerender('order-2');
  expect(signal?.aborted).toBe(true);

  await act(async () => {
    respond({ ...initialOrder, inventory_confirmed: true });
  });
  expect(captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
});

it('suppresses web emission when attribution=native is present from external browser handoff', async () => {
  window.history.replaceState(
    {},
    '',
    '/ogabassey/order-success?orderId=order-1&attribution=native'
  );
  renderHook(() =>
    useOrderSuccessPaymentCompleted(
      input({
        order: { ...initialOrder, inventory_confirmed: true },
      })
    )
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(fetchOrder).not.toHaveBeenCalled();
  expect(captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
  expect(
    window.sessionStorage.getItem('baci:bnpl-native-attribution:order-1')
  ).toBe('1');
});
