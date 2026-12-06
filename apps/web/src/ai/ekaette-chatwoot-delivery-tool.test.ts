import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadMerchantRates: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/app/api/shipping/quotes/load-public-merchant-rates', () => ({
  loadPublicMerchantRates: mocks.loadMerchantRates,
}));

import { createDeliveryEstimateTool } from './ekaette-chatwoot-delivery-tool';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const execCtx = { toolCallId: 'tc-delivery', messages: [] };

describe('createDeliveryEstimateTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects non-NGN merchant currencies without calling rate lookup', async () => {
    const onDeliveryQuote = vi.fn();
    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'USD',
      onDeliveryQuote,
    });

    const result = await deliveryTool.execute?.({ state: 'Lagos' }, execCtx);
    expect(result).toEqual({
      available: false,
      reason: 'merchant_currency_not_ngn',
    });
    expect(mocks.loadMerchantRates).not.toHaveBeenCalled();
    expect(onDeliveryQuote).toHaveBeenLastCalledWith(undefined);
  });

  it('returns unconfirmed timeline note for unknown Nigerian states', async () => {
    const onDeliveryQuote = vi.fn();
    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      onDeliveryQuote,
    });

    const result = await deliveryTool.execute?.({ state: 'Atlantis' }, execCtx);
    expect(result).toEqual({
      available: false,
      reason: 'unknown_nigerian_state',
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
    });
    expect(onDeliveryQuote).toHaveBeenLastCalledWith(undefined);
  });

  it('derives timelineNote from returned shipping options and reports quote via callback', async () => {
    const onDeliveryQuote = vi.fn();
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-1',
          provider: 'MERCHANT',
          serviceTier: 'Standard',
          carrierName: 'Store Courier',
          displayName: 'Lagos Standard',
          deliveryRange: '2-3 business days',
          price: 3500,
          currency: 'NGN',
          isStationPickup: false,
        },
        {
          id: 'q-2',
          provider: 'MERCHANT',
          serviceTier: 'Pickup',
          carrierName: 'Store Pickup',
          displayName: 'Ikeja Pickup',
          price: 0,
          currency: 'NGN',
          isStationPickup: true,
        },
      ],
    });

    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      onDeliveryQuote,
    });

    const result = await deliveryTool.execute?.(
      { state: 'Lagos', subtotal: 450000 },
      execCtx
    );

    expect(result).toMatchObject({
      available: true,
      state: 'Lagos',
      currency: 'NGN',
      timelineNote:
        'Estimated delivery to Lagos: 2-3 business days. Exact timeline confirmed at checkout.',
      options: [
        {
          displayName: 'Lagos Standard',
          price: 3500,
          currency: 'NGN',
          deliveryRange: '2-3 business days',
        },
        {
          displayName: 'Ikeja Pickup',
          price: 0,
          currency: 'NGN',
          isPickup: true,
        },
      ],
    });
    expect(onDeliveryQuote).toHaveBeenCalledTimes(1);
  });

  it('returns rate_lookup_unavailable when loadPublicMerchantRates fails or throws', async () => {
    const onDeliveryQuote = vi.fn();
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [],
      loadFailed: true,
    });

    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      onDeliveryQuote,
    });

    const failedResult = await deliveryTool.execute?.(
      { state: 'Lagos' },
      execCtx
    );
    expect(failedResult).toEqual({
      available: false,
      state: 'Lagos',
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
      reason: 'rate_lookup_unavailable',
    });

    mocks.loadMerchantRates.mockRejectedValueOnce(new Error('timeout'));
    const thrownResult = await deliveryTool.execute?.(
      { state: 'Lagos' },
      execCtx
    );
    expect(thrownResult).toEqual({
      available: false,
      state: 'Lagos',
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
      reason: 'rate_lookup_unavailable',
    });
    expect(onDeliveryQuote).toHaveBeenLastCalledWith(undefined);
  });

  it('excludes pickup readiness ranges from delivery timelineNote', async () => {
    const onDeliveryQuote = vi.fn();
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-pickup',
          provider: 'MERCHANT',
          serviceTier: 'Pickup',
          carrierName: 'Store Pickup',
          displayName: 'Ikeja Pickup',
          deliveryRange: 'Ready in 2 hours',
          price: 0,
          currency: 'NGN',
          isStationPickup: true,
        },
        {
          id: 'q-ship',
          provider: 'MERCHANT',
          serviceTier: 'Standard',
          carrierName: 'Courier',
          displayName: 'Standard Delivery',
          price: 4000,
          currency: 'NGN',
          isStationPickup: false,
        },
      ],
    });

    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      onDeliveryQuote,
    });

    const result = await deliveryTool.execute?.({ state: 'Lagos' }, execCtx);
    expect(result).toMatchObject({
      available: true,
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
    });
  });

  it('returns no_shipping_options when quotes are empty or have blank displayName', async () => {
    const onDeliveryQuote = vi.fn();
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-empty',
          provider: 'MERCHANT',
          serviceTier: 'Standard',
          carrierName: 'Courier',
          displayName: '   ',
          price: 4000,
          currency: 'NGN',
        },
      ],
    });

    const deliveryTool = createDeliveryEstimateTool({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      onDeliveryQuote,
    });

    const result = await deliveryTool.execute?.({ state: 'Lagos' }, execCtx);
    expect(result).toEqual({
      available: false,
      state: 'Lagos',
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
      reason: 'no_shipping_options',
    });
    expect(onDeliveryQuote).toHaveBeenLastCalledWith(undefined);
  });
});
