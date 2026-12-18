import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShippingQuoteRefresh } from './shipping-options-quote-refresh';
import { requestShippingOptions } from './shipping-options-quote-request';

vi.mock('./shipping-options-quote-request', () => ({
  requestShippingOptions: vi.fn(),
}));

const mockRequest = vi.mocked(requestShippingOptions);

describe('useShippingQuoteRefresh payload forwarding', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockRequest.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('threads optional valid UUID product_id into quoteItems and omits non-UUID ids', async () => {
    const productId = '550e8400-e29b-41d4-a716-446655440000';
    mockRequest.mockResolvedValue({
      quotes: [
        {
          id: 'q-1',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIG Logistics - q-1',
          estimatedDays: 2,
          price: 2000,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
        },
      ],
      sessionId: 'session-1',
    });

    renderHook(() =>
      useShippingQuoteRefresh({
        merchantId: 'merchant-1',
        receiverCity: 'Lagos',
        receiverState: 'Lagos',
        receiverAddress: '12 Station Road',
        receiverPhone: '08012345678',
        receiverName: 'Ada Lovelace',
        cartItems: [
          { id: productId, name: 'Phone', quantity: 1, price: 50000 },
          { id: 'synthetic-line', name: 'Case', quantity: 1, price: 5000 },
        ],
        cartSubtotal: 55000,
        onSelect: vi.fn(),
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });

    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        quoteItems: [
          {
            product_id: productId,
            name: 'Phone',
            quantity: 1,
            weight: 1,
            value: 50000,
          },
          {
            name: 'Case',
            quantity: 1,
            weight: 1,
            value: 5000,
          },
        ],
      })
    );
  });
});
