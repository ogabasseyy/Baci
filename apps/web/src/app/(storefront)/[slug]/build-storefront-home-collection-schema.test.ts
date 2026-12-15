import { describe, expect, it } from 'vitest';
import { OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT } from '@/components/storefront/ogabassey/config/products';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildStorefrontHomeCollectionSchema } from './build-storefront-home-collection-schema';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  site_description: 'Official smartphone and gadget store in Lagos.',
  trust_profile: {
    return_policy: {
      summary: '7-day return window',
      window_days: 7,
      return_method: 'mail',
      return_fees: 'free',
    },
  },
} as unknown as CachedMerchant;

function makeProduct(index: number): Product {
  return {
    id: `prod-${index}`,
    name: `Gadget ${index}`,
    slug: `gadget-${index}`,
    description: 'Flagship phone',
    status: 'active',
    price: 500_000 + index,
    manage_stock: false,
    stock: 0,
    image: 'https://ogabassey.com/p.jpg',
    imageLarge: 'https://ogabassey.com/p.jpg',
    imageHint: 'phone',
    brand: 'Apple',
    gtin: '',
    mpn: '',
    category: 'Smartphones',
    category_slug: 'smartphones',
  };
}

describe('buildStorefrontHomeCollectionSchema', () => {
  it('returns null when the merchant has no active products', () => {
    expect(
      buildStorefrontHomeCollectionSchema({
        baseUrl: 'https://ogabassey.com',
        currencyCode: 'NGN',
        isOgabasseyTemplate: true,
        merchant,
        merchantProducts: [],
      })
    ).toBeNull();
  });

  it('caps Ogabassey home schema products and wires merchant trustProfile into ItemList offers', () => {
    const products = Array.from(
      { length: OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT + 4 },
      (_, idx) => makeProduct(idx + 1)
    );
    const schema = buildStorefrontHomeCollectionSchema({
      baseUrl: 'https://ogabassey.com',
      currencyCode: 'NGN',
      isOgabasseyTemplate: true,
      merchant,
      merchantProducts: products,
    });

    expect(schema).not.toBeNull();
    const mainEntity = schema?.mainEntity as {
      numberOfItems?: number;
      itemListElement?: Array<{
        item?: {
          offers?: {
            hasMerchantReturnPolicy?: { merchantReturnDays?: number };
          };
        };
      }>;
    };
    expect(mainEntity?.numberOfItems).toBe(OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT);
    const firstItem = mainEntity?.itemListElement?.[0]?.item;
    expect(firstItem?.offers?.hasMerchantReturnPolicy?.merchantReturnDays).toBe(
      14
    );
  });
});
