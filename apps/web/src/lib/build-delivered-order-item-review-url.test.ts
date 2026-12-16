import { describe, expect, it } from 'vitest';
import { buildDeliveredOrderItemReviewUrl } from './build-delivered-order-item-review-url';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';

describe('buildDeliveredOrderItemReviewUrl', () => {
  it('builds canonical category PDP deep links with ?review=1&order=<uuid>#reviews', () => {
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
        ORDER_ID
      )
    ).toBe(
      `https://ogabassey.com/smartphones/iphone-13?review=1&order=${ORDER_ID}#reviews`
    );
  });

  it('falls back to /products/<slug> when no category is resolved and returns undefined for custom items', () => {
    expect(
      buildDeliveredOrderItemReviewUrl(
        {
          name: 'Adapter',
          quantity: 1,
          product_id: PRODUCT_ID,
          products: { id: PRODUCT_ID, slug: 'usb-c-adapter', category: null },
        },
        'https://store.usebaci.com',
        'non-uuid-order'
      )
    ).toBe('https://store.usebaci.com/products/usb-c-adapter?review=1#reviews');

    expect(
      buildDeliveredOrderItemReviewUrl(
        { name: 'Custom Fee', quantity: 1 },
        'https://store.usebaci.com',
        ORDER_ID
      )
    ).toBeUndefined();

    expect(
      buildDeliveredOrderItemReviewUrl(
        { name: 'Adapter', quantity: 1, product_id: PRODUCT_ID },
        'javascript:alert(1)',
        ORDER_ID
      )
    ).toBeUndefined();
  });
});
