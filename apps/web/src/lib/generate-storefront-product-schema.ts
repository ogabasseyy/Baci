import { OGABASSEY_URL } from '@/config/ogabassey';
import { describeProductVariants } from './describe-product-variants';
import { getProductSchemaDescription } from './get-product-schema-description';
import type { Product } from './products';
import { generateProductSchema, type ProductSchemaOptions } from './seo-utils';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

/** Build storefront Product JSON-LD with volatile retail claims removed from narrative copy. */
export function generateStorefrontProductSchema(
  product: Product,
  merchantName: string = 'Baci Store',
  currency: string = 'USD',
  country: string = 'NG',
  merchantLogo?: string,
  trustProfile?: MerchantTrustProfile,
  options: Omit<ProductSchemaOptions, 'description'> = {}
) {
  const schema = generateProductSchema(
    product,
    merchantName,
    currency,
    country,
    merchantLogo,
    trustProfile,
    {
      ...options,
      description: getProductSchemaDescription(product, merchantName),
    }
  );

  const variants = product.variants;
  if (
    options.merchantBaseUrl === OGABASSEY_URL &&
    variants &&
    Array.isArray(schema.hasVariant) &&
    variants.length === schema.hasVariant.length
  ) {
    // generateProductSchema emits one Product per variant in source order.
    const descriptions = describeProductVariants(variants);
    schema.hasVariant = schema.hasVariant.map((item, index) => {
      const description = descriptions[index];
      return description && item !== null && typeof item === 'object'
        ? { ...item, description }
        : item;
    });
  }
  return schema;
}
