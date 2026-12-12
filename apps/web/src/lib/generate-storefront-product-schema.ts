import { OGABASSEY_URL } from '@/config/ogabassey';
import { getProductSchemaDescription } from './get-product-schema-description';
import { getNormalizedVariantAttribute } from './product-schema-attribute';
import type { Product, ProductVariant } from './products';
import { generateProductSchema, type ProductSchemaOptions } from './seo-utils';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

const conditionLabels = {
  new: 'New',
  used: 'Used',
  open_box: 'Open box',
  refurbished: 'Refurbished',
} as const;

// Include only short, recognisable options. Never repeat the group narrative per SKU.
function describeVariant({ attributes, condition }: ProductVariant) {
  const storage = getNormalizedVariantAttribute(attributes, ['storage']);
  const ram = getNormalizedVariantAttribute(attributes, ['ram']);
  const sim = getNormalizedVariantAttribute(attributes, [
    'sim_type',
    'sim type',
  ]);
  const color = getNormalizedVariantAttribute(attributes, ['color', 'colour']);
  const capacity = /^\d{1,4}\s?(?:MB|GB|TB)$/i;
  const parts = [
    condition &&
      Object.hasOwn(conditionLabels, condition) &&
      conditionLabels[condition],
    storage && capacity.test(storage) && `${storage} storage`,
    ram && capacity.test(ram) && `${ram} RAM`,
    sim &&
      /^(?:eSIM(?: only| locked)?|physical(?: SIM)?(?: ?\+ ?eSIM)?|Wi-Fi only|dual SIM)$/i.test(
        sim
      ) &&
      sim,
    color && /^[A-Za-z][A-Za-z -]{0,29}$/.test(color) && color,
  ].filter(Boolean);
  return parts.length ? `${parts.join(', ')}.` : undefined;
}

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
    schema.hasVariant = schema.hasVariant.map((item, index) => {
      const variant = variants[index];
      const description = variant && describeVariant(variant);
      return description && item !== null && typeof item === 'object'
        ? { ...item, description }
        : item;
    });
  }
  return schema;
}
