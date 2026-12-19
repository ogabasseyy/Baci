import { describe, expect, it } from 'vitest';
import { buildAnalyticsEventData } from './build-analytics-event-data';

describe('buildAnalyticsEventData', () => {
  it('normalizes checkout fallback fields without undefined values', () => {
    expect(
      buildAnalyticsEventData(
        {
          custom_data: {
            campaign_variant: 'checkout-b',
            contents: [{ id: 'sku-1', quantity: 1 }],
            currency: 'NGN',
            order_id: 'order-1',
            value: 100,
          },
          event_type: 'purchase',
          merchant_id: 'merchant-1',
        },
        'purchase'
      )
    ).toEqual({
      targets: [],
      currency: 'NGN',
      custom_data: {
        campaign_variant: 'checkout-b',
        contents: [{ id: 'sku-1', quantity: 1 }],
        currency: 'NGN',
        order_id: 'order-1',
        value: 100,
      },
      item_count: 1,
      items: [{ id: 'sku-1', quantity: 1 }],
      order_id: 'order-1',
      total: 100,
    });
  });

  it('keeps arbitrary custom fields nested', () => {
    expect(
      buildAnalyticsEventData(
        {
          custom_data: { campaign_variant: 'b' },
          event_type: 'custom_event',
          merchant_id: 'merchant-1',
        },
        'custom_event'
      )
    ).toEqual({
      custom_data: { campaign_variant: 'b' },
    });
  });

  it('preserves mobile product conversion contents from custom data', () => {
    expect(
      buildAnalyticsEventData(
        {
          custom_data: {
            campaign_variant: 'cart-b',
            contents: [{ id: 'sku-1', name: 'Phone', price: 100, quantity: 2 }],
            currency: 'NGN',
            value: 200,
          },
          event_type: 'add_to_cart',
          merchant_id: 'merchant-1',
        },
        'add_to_cart'
      )
    ).toEqual({
      targets: [],
      currency: 'NGN',
      custom_data: {
        campaign_variant: 'cart-b',
        contents: [{ id: 'sku-1', name: 'Phone', price: 100, quantity: 2 }],
        currency: 'NGN',
        value: 200,
      },
      items: [{ id: 'sku-1', name: 'Phone', price: 100, quantity: 2 }],
      total: 200,
    });
  });

  describe('bugfix: shopper user agent stored in event data', () => {
    it('does not copy the visitor user agent into the stored event data', () => {
      const data = buildAnalyticsEventData(
        {
          custom_data: {},
          event_type: 'page_view',
          merchant_id: 'merchant-1',
          session_id: 'session-1',
          user_agent: 'Mozilla/5.0 Sensitive',
        },
        'page_view'
      );
      expect(data).not.toHaveProperty('user_agent');
      expect(data).toMatchObject({ session_id: 'session-1' });
    });
  });
});

it('stores only consented search result metadata without outbound targets', () => {
  const input = {
    event_type: 'search_result_click',
    merchant_id: 'shop',
    product_id: 'product',
    search_term: 'phone',
    results_count: 28,
    custom_data: { position: 21 },
    session_id: 'sess_abc',
  };
  expect(buildAnalyticsEventData(input, input.event_type)).toEqual({});
  expect(
    buildAnalyticsEventData(
      { ...input, analytics_consent: true },
      input.event_type
    )
  ).toEqual({
    session_id: 'sess_abc',
    search_term: 'phone',
    product_id: 'product',
    position: 21,
    results_count: 28,
  });
});
