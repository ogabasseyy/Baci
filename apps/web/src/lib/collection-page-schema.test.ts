import { describe, expect, it } from 'vitest';
import {
  generateCollectionPageSchema,
  toAbsoluteSchemaUrl,
} from './collection-page-schema';

describe('collection-page-schema', () => {
  it('resolves valid relative URLs and returns empty string for invalid URLs', () => {
    expect(toAbsoluteSchemaUrl('https://ogabassey.com', '/smartphones')).toBe(
      'https://ogabassey.com/smartphones'
    );
    expect(toAbsoluteSchemaUrl('https://ogabassey.com', '')).toBe('');
    expect(toAbsoluteSchemaUrl('not a url', 'http://[invalid')).toBe('');
  });

  it('emits normalized #collection @id and ItemList products for category pages', () => {
    const schema = generateCollectionPageSchema({
      name: 'Smartphones',
      description: 'Compare latest smartphones in Nigeria.',
      url: 'https://ogabassey.com/smartphones/',
      merchantName: 'Ogabassey',
      currency: 'NGN',
      products: [
        {
          id: 'prod-1',
          name: 'iPhone 16',
          slug: 'iphone-16',
          category_slug: 'smartphones',
          price: 1200000,
          image: 'https://cdn.ogabassey.com/products/iphone-16.jpg',
          stock_quantity: 5,
          manage_stock: true,
        },
      ],
    });

    expect(schema['@id']).toBe('https://ogabassey.com/smartphones#collection');
    expect(schema.url).toBe('https://ogabassey.com/smartphones/');
    expect(schema.mainEntity).toMatchObject({
      '@type': 'ItemList',
      numberOfItems: 1,
    });
  });

  it('attaches deduplicated @id return and shipping policies onto CollectionPage offers when trustProfile is provided', () => {
    const schema = generateCollectionPageSchema({
      name: 'Smartphones',
      description: 'Compare latest smartphones in Nigeria.',
      url: 'https://ogabassey.com/smartphones',
      merchantName: 'Ogabassey',
      country: 'NG',
      currency: 'NGN',
      trustProfile: {
        returnPolicy: {
          summary: '7-day returns',
          windowDays: 7,
          returnMethod: 'mail',
          returnFees: 'free',
          localRoute: '/returns',
        },
        shippingPolicy: {
          summary: 'Nationwide delivery',
          regions: ['NG'],
          handlingDaysMin: 0,
          handlingDaysMax: 1,
          transitDaysMin: 1,
          transitDaysMax: 3,
          shippingFeeType: 'free',
          localRoute: '/shipping',
        },
        socialLinks: {},
        derivedLinks: {},
      },
      products: [
        {
          id: 'prod-1',
          name: 'iPhone 16',
          slug: 'iphone-16',
          category_slug: 'smartphones',
          price: 1200000,
          image: 'https://cdn.ogabassey.com/products/iphone-16.jpg',
          manage_stock: false,
          stock: 0,
        },
        {
          id: 'prod-2',
          name: 'Galaxy S25',
          slug: 'galaxy-s25',
          category_slug: 'smartphones',
          price: 1350000,
          image: 'https://cdn.ogabassey.com/products/galaxy-s25.jpg',
          manage_stock: false,
          stock: 0,
        },
      ],
    });

    const items = (
      schema.mainEntity as unknown as {
        itemListElement: Array<{
          item: { offers: Record<string, unknown> };
        }>;
      }
    ).itemListElement;

    expect(items[0].item.offers).toMatchObject({
      availability: 'https://schema.org/InStock',
      hasMerchantReturnPolicy: expect.objectContaining({
        '@type': 'MerchantReturnPolicy',
        '@id': 'https://ogabassey.com/smartphones#return-policy',
        merchantReturnDays: 7,
      }),
      shippingDetails: expect.objectContaining({
        '@type': 'OfferShippingDetails',
        '@id': 'https://ogabassey.com/smartphones#shipping-policy',
      }),
    });
    expect(items[1].item.offers).toMatchObject({
      hasMerchantReturnPolicy: {
        '@id': 'https://ogabassey.com/smartphones#return-policy',
      },
      shippingDetails: {
        '@id': 'https://ogabassey.com/smartphones#shipping-policy',
      },
    });
  });
});
