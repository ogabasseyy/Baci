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

  it('attaches self-contained return and shipping policies onto every CollectionPage product offer when trustProfile is provided', () => {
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

    for (const item of items) {
      expect(item.item.offers).toMatchObject({
        availability: 'https://schema.org/InStock',
        hasMerchantReturnPolicy: expect.objectContaining({
          '@type': 'MerchantReturnPolicy',
          merchantReturnDays: 7,
        }),
        shippingDetails: expect.objectContaining({
          '@type': 'OfferShippingDetails',
        }),
      });
    }
  });

  it('excludes draft and archived products from CollectionPage ItemList offers', () => {
    const schema = generateCollectionPageSchema({
      name: 'Smartphones',
      url: 'https://ogabassey.com/smartphones',
      currency: 'NGN',
      country: 'NG',
      merchantName: 'Ogabassey',
      products: [
        {
          id: 'active-1',
          name: 'iPhone 16',
          slug: 'iphone-16',
          status: 'active',
          price: 1200000,
          image: 'https://cdn.ogabassey.com/products/iphone-16.jpg',
          manage_stock: false,
          stock: 0,
        },
        {
          id: 'draft-1',
          name: 'Secret Draft Phone',
          slug: 'secret-draft-phone',
          status: 'draft',
          price: 999000,
          image: 'https://cdn.ogabassey.com/products/secret.jpg',
          manage_stock: false,
          stock: 10,
        },
        {
          id: 'archived-1',
          name: 'Retired Phone',
          slug: 'retired-phone',
          status: 'archived',
          price: 450000,
          image: 'https://cdn.ogabassey.com/products/retired.jpg',
          manage_stock: false,
          stock: 10,
        },
      ],
    });

    const mainEntity = schema.mainEntity as unknown as {
      numberOfItems: number;
      itemListElement: Array<{ item: { name: string } }>;
    };
    expect(mainEntity.numberOfItems).toBe(1);
    expect(mainEntity.itemListElement.map((entry) => entry.item.name)).toEqual([
      'iPhone 16',
    ]);
  });

  it('omits return and shipping policy fields cleanly without fabricating defaults when trustProfile is omitted', () => {
    const schema = generateCollectionPageSchema({
      name: 'Smartphones',
      url: 'https://ogabassey.com/smartphones',
      currency: 'NGN',
      country: 'NG',
      merchantName: 'Ogabassey',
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
      ],
    });

    const offer = (
      schema.mainEntity as unknown as {
        itemListElement: Array<{
          item: { offers: Record<string, unknown> };
        }>;
      }
    ).itemListElement[0]?.item.offers;

    expect(offer).toMatchObject({
      '@type': 'Offer',
      availability: 'https://schema.org/InStock',
      priceCurrency: 'NGN',
    });
    expect(offer).not.toHaveProperty('hasMerchantReturnPolicy');
    expect(offer).not.toHaveProperty('shippingDetails');
  });
});
