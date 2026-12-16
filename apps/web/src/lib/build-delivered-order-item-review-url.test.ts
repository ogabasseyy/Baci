import { describe, expect, it } from 'vitest';
import { buildDeliveredOrderItemReviewUrl } from './build-delivered-order-item-review-url';
import { deriveOrderReviewToken } from './derive-order-review-token';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const TRACKING_TOKEN = 'track-token-abc-123';

describe('buildDeliveredOrderItemReviewUrl', () => {
  it('builds canonical category PDP deep links with signed ?review=1&order=<uuid>&rt=<hmac>#reviews', () => {
    const expectedToken = deriveOrderReviewToken(ORDER_ID, TRACKING_TOKEN);
    expect(
      buildDeliveredOrderItemReviewUrl(
        {
          name: 'iPhone 13',
          quantity: 1,
          product_id: PRODUCT_ID,
          products: {
            id: PRODUCT_ID,
            slug: 'iphone-13',
            category: 'Smartphones',
            categories: { slug: 'smartphones', is_active: true },
          },
        },
        'https://ogabassey.com',
        ORDER_ID,
        TRACKING_TOKEN
      )
    ).toBe(
      `https://ogabassey.com/smartphones/iphone-13?review=1&order=${ORDER_ID}&rt=${expectedToken}#reviews`
    );
  });

  it('omits order/rt when trackingToken is absent and returns undefined for custom items', () => {
    expect(
      buildDeliveredOrderItemReviewUrl(
        {
          name: 'Adapter',
          quantity: 1,
          product_id: PRODUCT_ID,
          products: { id: PRODUCT_ID, slug: 'usb-c-adapter', category: null },
        },
        'https://store.usebaci.com',
        ORDER_ID,
        null
      )
    ).toBe('https://store.usebaci.com/products/usb-c-adapter?review=1#reviews');

    expect(
      buildDeliveredOrderItemReviewUrl(
        { name: 'Custom Fee', quantity: 1 },
        'https://store.usebaci.com',
        ORDER_ID,
        TRACKING_TOKEN
      )
    ).toBeUndefined();

    expect(
      buildDeliveredOrderItemReviewUrl(
        { name: 'Adapter', quantity: 1, product_id: PRODUCT_ID },
        'javascript:alert(1)',
        ORDER_ID,
        TRACKING_TOKEN
      )
    ).toBeUndefined();
  });
});
