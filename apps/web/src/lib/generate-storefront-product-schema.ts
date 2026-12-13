import { OGABASSEY_URL } from '@/config/ogabassey';
import {
  MAX_CAPACITY_INPUT_LENGTH,
  MAX_VARIANT_DESCRIPTION_LENGTH,
  MAX_VARIANT_OPTION_LENGTH,
  optionPatterns,
  touchDisplayPattern,
} from '@/config/variant-description';
import { distinguishVariantDescriptions } from './distinguish-variant-descriptions';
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

function extraOptions(attributes: ProductVariant['attributes']) {
  const options = new Set<string>();
  for (const [key, pattern] of optionPatterns) {
    const value = getNormalizedVariantAttribute(attributes, [key]);
    if (
      !value ||
      value.length > MAX_VARIANT_OPTION_LENGTH ||
      !pattern.test(value)
    )
      continue;
    if (key === 'band_size') options.add(`band size ${value}`);
    else if (key === 'size' && /^\d+$/.test(value))
      options.add(`size ${value}`);
    else options.add(value);
  }
  if (![...options].some((text) => /touch(?:screen)?\b/i.test(text))) {
    for (const key of ['display_type', 'display']) {
      const display = getNormalizedVariantAttribute(attributes, [key]);
      // Only recognise known display formats. Prose can negate a touch claim.
      const match = display?.match(touchDisplayPattern);
      if (match) {
        options.add(match[1] ? 'Non-touch' : 'Touchscreen');
        break;
      }
    }
  }
  return [...options];
}

function singleCapacity(value: string | undefined, pattern: RegExp) {
  if (!value || value.length > MAX_CAPACITY_INPUT_LENGTH) return undefined;
  const capacity = value.match(pattern)?.[1];
  if (!capacity) return undefined;
  // A module breakdown such as 16GB (2×8GB) still expresses one total.
  const remainder = value
    .slice(capacity.length)
    .replace(/\(\d+[×x]\d+ ?GB(?:, (?:🧩 )?UPGRADABLE)?\)/i, '');
  return /\d ?(?:MB|GB|TB)\b/i.test(remainder) ? undefined : capacity;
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
  // Only emit the capacity, never free-form supplier notes after the units.
  const disk = singleCapacity(
    storage,
    /^(\d{1,4} ?(?:MB|GB|TB))(?: (?:SSD|HDD|NVMe|PCIe|eMMC|UFS)\b|$)/i
  );
  const memory = singleCapacity(
    ram,
    /^(\d{1,4} ?(?:MB|GB|TB))(?: (?:RAM|(?:LP)?DDR[2-6]X?)\b|$)/i
  );
  const parts = [
    condition &&
      Object.hasOwn(conditionLabels, condition) &&
      conditionLabels[condition],
    disk && `${disk} storage`,
    memory && `${memory} RAM`,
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
    if (next.length < MAX_VARIANT_DESCRIPTION_LENGTH) text = next;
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
    const descriptions = distinguishVariantDescriptions(
      variants,
      variants.map((variant) => variant && describeVariant(variant))
    );
    schema.hasVariant = schema.hasVariant.map((item, index) => {
      const description = descriptions[index];
      return description && item !== null && typeof item === 'object'
        ? { ...item, description }
        : item;
    });
  }
  return schema;
}
