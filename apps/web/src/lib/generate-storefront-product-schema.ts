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
  ['size', /^(?:\d{2}|\d{1,2}(?:\.\d)?(?:-inch|"|mm))$/i],
  [
    'band',
    /^(?:[A-Za-z]{2,15} ){1,3}(?:Ocean Band|Alpine Loop|Trail Loop|Milanese Loop)$/i,
  ],
  [
    'processor',
    /^(?:(?:\d{1,2}th Gen )?(?:Intel )?(?:Core )?(?:i[3579](?:-\d{4,5}[a-z]{1,2}\d?)?|Ultra [579](?: \d{3}[a-z])?)(?:[ -]\d{1,2}th Gen)?|M[1-9](?: Pro| Max)?(?: \d{1,2}-core)?)$/i,
  ],
  ['band_size', /^(?:XS|S|M|L|XL)$/i],
  ['region', /^(?:Japan|Europe|US|UK)$/i],
  ['series', /^(?:Real|Crystal) UHD$/i],
  ['generation', /^(?:1st|2nd|3rd|\d{1,2}th) Generation$/i],
  ['model', /^(?:Lite|Standard - Extended Battery|Fat|Slim(?: Digital)?)$/i],
  ['compatibility', /^Galaxy Z Fold\d{1,2}(?: Ultra)?$/i],
  ['touchbar', /^(?:Non-)?TouchBar$/i],
  ['keyboard', /^(?:With|Without|(?:RGB )?Backlit) Keyboard$/i],
  ['chip_configuration', /^\d{1,2}-core CPU and \d{1,2}-core GPU$/i],
  [
    'display_type',
    /^(?:\d{1,2}(?:\.\d)?(?:-inch|") )?(?:\d{2,3}Hz )?(?:FHD|UHD|QHD|WUXGA|WQXGA)\+?(?: IPS| Touchscreen| Non-Touch)?(?: Display)?$/i,
  ],
  [
    'gpu',
    /^(?:\d{1,2}GB (?:NVIDIA (?:GeForce )?)?RTX \d{4}(?: Ti)?|Integrated|Intel Iris Xe) Graphics$/i,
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
    if (!value || value.length > 40 || !pattern.test(value)) continue;
    if (key === 'band_size') options.add(`band size ${value}`);
    else if (key === 'size' && /^\d+$/.test(value))
      options.add(`size ${value}`);
    else options.add(value);
  }
  if (![...options].some((text) => /touch(?:screen)?\b/i.test(text))) {
    for (const key of ['display_type', 'display']) {
      const display = getNormalizedVariantAttribute(attributes, [key]);
      // Only recognise known display formats. Prose can negate a touch claim.
      if (display && /\bnon[- ]touch(?:screen)?(?: display)?$/i.test(display)) {
        options.add('Non-touch');
        break;
      } else if (
        display &&
        /^(?:\d{1,2}(?:\.\d)?(?:-inch|") )?(?:(?:FHD|UHD|QHD|WUXGA|WQXGA)\+? )?(?:(?:4K|\d{3,4}[x×]\d{3,4}) )?touch(?:screen)?(?: display)?$/i.test(
          display
        )
      ) {
        options.add('Touchscreen');
        break;
      }
    }
  }
  return [...options];
}

function singleCapacity(value: string | undefined, pattern: RegExp) {
  if (!value || value.length > 180) return undefined;
  const capacity = value.match(pattern)?.[1];
  if (!capacity) return undefined;
  // A module breakdown such as 16GB (2×8GB) still expresses one total.
  const remainder = value
    .slice(capacity.length)
    .replace(/\(\d+[×x]\d+ ?GB\b[^)]{0,60}\)/gi, '');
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
