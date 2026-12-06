// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontOrderData } from './fetch-storefront-order';
import { useOrderSuccessLookup } from './use-order-success-lookup';

const mockFetchStorefrontOrderData = vi.fn();

vi.mock('./fetch-storefront-order', () => ({
  fetchStorefrontOrderData: (...args: unknown[]) =>
    mockFetchStorefrontOrderData(...args),
}));

const sampleOrder: StorefrontOrderData = {
  id: 'ord-1',
  order_number: 'ORD-001',
  subtotal: 1000,
  shipping_cost: 0,
  total: 1000,
  payment_status: 'paid',
  shipping_status: 'pending',
  items: [],
};

describe('useOrderSuccessLookup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not fetch before search params are ready or without an orderId', () => {
    const { result } = renderHook(() =>
      useOrderSuccessLookup({
        isReady: false,
        lookupEmail: null,
        merchantSlug: 'ogabassey',
        orderId: 'ord-1',
        orderToken: 'tok-1',
      })
    );

    expect(mockFetchStorefrontOrderData).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(true);
    expect(result.current.order).toBeNull();
  });

  it('fetches the order and computes an ISO estimated delivery date', async () => {
    mockFetchStorefrontOrderData.mockResolvedValue(sampleOrder);

    const { result } = renderHook(() =>
      useOrderSuccessLookup({
        isReady: true,
        lookupEmail: 'buyer@example.com',
        merchantSlug: 'ogabassey',
        orderId: 'ord-1',
        orderToken: 'tok-1',
      })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockFetchStorefrontOrderData).toHaveBeenCalledWith(
      'ord-1',
      'ogabassey',
      'tok-1',
      'buyer@example.com'
    );
    expect(result.current.order).toEqual(sampleOrder);
    expect(result.current.estimatedDeliveryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('handles null lookup responses cleanly without setting an order', async () => {
    mockFetchStorefrontOrderData.mockResolvedValue(null);

    const { result } = renderHook(() =>
      useOrderSuccessLookup({
        isReady: true,
        lookupEmail: null,
        merchantSlug: 'ogabassey',
        orderId: 'ord-missing',
        orderToken: null,
      })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.order).toBeNull();
    expect(result.current.estimatedDeliveryDate).toBeUndefined();
  });
});
