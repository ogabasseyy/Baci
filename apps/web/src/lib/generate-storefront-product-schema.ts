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

// Use option-specific formats rather than copying arbitrary catalog text into JSON-LD.
const optionPatterns: [string, RegExp][] = [
  [
    'platform',
    /^(?:(?:PlayStation |PS)[45]|(?:Nintendo )?Switch(?: 2)?|Xbox(?: Series [XS])?|Google Stadia)$/i,
  ],
  [
    'connectivity',
    /^(?:Wi-?Fi(?: \+ (?:Cellular|Ethernet))?|[45]G|LTE|GPS(?: \+ (?:Cellular|LTE))?|Bluetooth|Wired|USB-[AC])$/i,
  ],
  ['case_size', /^\d{2}mm$/i],
  ['size', /^\d{1,2}(?:\.\d)?(?:-inch|"|mm)$/i],
  [
    'band',
    /^(?:[A-Za-z]{2,15} ){1,3}(?:Ocean Band|Alpine Loop|Trail Loop|Milanese Loop)$/i,
  ],
  [
    'processor',
    /^(?:(?:\d{1,2}th Gen )?(?:Intel )?(?:Core )?(?:i[3579](?:-\d{4,5}[a-z]{1,2}\d?)?|Ultra [579](?: \d{3}[a-z])?)(?:[ -]\d{1,2}th Gen)?|M[1-9](?: Pro| Max)?(?: \d{1,2}-core)?)$/i,
  ],
  ['wattage', /^\d{1,3}(?:\.\d)?W$/i],
  ['plug_type', /^(?:UK 3-Pin|EU 2-Pin)$/i],
  ['device_count', /^(?:1 Device|[2-9] Devices)$/i],
  ['charging_case', /^(?:USB-C|Wireless) Charging Case$/i],
  ['glass', /^(?:Nano-texture|Standard) glass$/i],
  ['connector', /^(?:Lightning|USB-C)$/i],
];

function extraOptions(attributes: ProductVariant['attributes']) {
  const options = new Set<string>();
  for (const [key, pattern] of optionPatterns) {
    const value = getNormalizedVariantAttribute(attributes, [key]);
    if (value && value.length <= 40 && pattern.test(value)) options.add(value);
  }
  return [...options];
}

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
  let text = parts.join(', ');
  for (const option of extraOptions(attributes)) {
    if (parts.includes(option)) continue;
    const next = text ? `${text}, ${option}` : option;
    if (next.length < 150) text = next;
  }
  return text ? `${text}.` : undefined;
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
