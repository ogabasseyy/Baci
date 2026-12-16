import {
  type AssuranceItemLike,
  GADGET_COVER_V2_MIN_VALUE_NGN,
  isLaptopAssuranceItem,
} from './eligibility';
import { resolveAssurancePlanByFeePerUnit } from './plans';

const PHONE_PATTERNS: readonly RegExp[] = [
  /\biphone\b/i,
  /\bsmartphone\b/i,
  /\bphone\b/i,
  /\bgalaxy\s+[szamf]\d/i,
  /\bgalaxy\s+(?:note|fold|flip|ultra)\b/i,
  /\bpixel\s+\d/i,
  /\bredmi\b/i,
  /\bxiaomi\b/i,
  /\bpoco\b/i,
  /\btecno\b/i,
  /\binfinix\b/i,
  /\bitel\b/i,
  /\boneplus\b/i,
  /\boppo\b/i,
  /\bvivo\b/i,
  /\bhonor\b/i,
  /\bnokia\b/i,
];

const KNOWN_DEVICE_MAKES: ReadonlyArray<{ make: string; pattern: RegExp }> = [
  {
    make: 'Apple',
    pattern:
      /\b(?:apple|iphone|ipad|macbook|imac|airpods|watch\s+ultra|watch\s+series)\b/i,
  },
  { make: 'Samsung', pattern: /\b(?:samsung|galaxy)\b/i },
  { make: 'Google', pattern: /\b(?:google|pixel)\b/i },
  { make: 'Xiaomi', pattern: /\b(?:xiaomi|redmi|poco)\b/i },
  { make: 'Tecno', pattern: /\b(?:tecno|camon|spark|phantom)\b/i },
  { make: 'Infinix', pattern: /\b(?:infinix|hot\s+\d|note\s+\d|zero\s+\d)\b/i },
  { make: 'Itel', pattern: /\bitel\b/i },
  { make: 'Oppo', pattern: /\boppo\b/i },
  { make: 'Vivo', pattern: /\bvivo\b/i },
  { make: 'OnePlus', pattern: /\bone\s*plus\b/i },
  { make: 'Huawei', pattern: /\bhuawei\b/i },
  { make: 'Honor', pattern: /\bhonor\b/i },
  { make: 'Nokia', pattern: /\bnokia\b/i },
  { make: 'Motorola', pattern: /\bmotorola\b/i },
  { make: 'Sony', pattern: /\b(?:sony|playstation|ps5|ps4|xperia)\b/i },
  {
    make: 'HP',
    pattern: /\b(?:hp|pavilion|elitebook|probook|envy|spectre)\b/i,
  },
  { make: 'Dell', pattern: /\b(?:dell|latitude|inspiron|alienware|xps)\b/i },
  { make: 'Lenovo', pattern: /\b(?:lenovo|thinkpad|ideapad|legion)\b/i },
  { make: 'Asus', pattern: /\b(?:asus|zenbook|vivobook|rog)\b/i },
  { make: 'Acer', pattern: /\b(?:acer|aspire|nitro|predator)\b/i },
  { make: 'Microsoft', pattern: /\b(?:microsoft|surface|xbox)\b/i },
  { make: 'MSI', pattern: /\bmsi\b/i },
  { make: 'LG', pattern: /\blg\b/i },
  { make: 'Nintendo', pattern: /\b(?:nintendo|switch)\b/i },
];

export function inferDeviceTypeFromItem(
  item: Pick<
    AssuranceItemLike,
    'name' | 'category' | 'categorySlug' | 'category_slug'
  >
): 'Phone' | 'Laptop' | 'Others' {
  if (isLaptopAssuranceItem(item)) {
    return 'Laptop';
  }

  const combined = [
    item.name,
    item.category,
    item.categorySlug,
    item.category_slug,
  ]
    .filter(Boolean)
    .join(' ');

  if (PHONE_PATTERNS.some((pattern) => pattern.test(combined))) {
    return 'Phone';
  }

  return 'Others';
}

export function inferDeviceMakeFromItem(
  item: Pick<AssuranceItemLike, 'brand' | 'name'>
): string {
  const explicitBrand = item.brand?.trim();
  if (explicitBrand && explicitBrand.toLowerCase() !== 'generic') {
    return explicitBrand;
  }

  const name = item.name?.trim() ?? '';
  for (const entry of KNOWN_DEVICE_MAKES) {
    if (entry.pattern.test(name)) {
      return entry.make;
    }
  }

  return 'Other';
}

/**
 * Route phones, tablets, and laptops valued at >= ₦100,000 through
 * Gadget Cover V2, falling back to Laptop Insurance (Basic) only for laptops
 * below ₦100,000.
 */
export function resolveAssuranceMyCoverProductId(options: {
  isLaptop: boolean;
  insuredValue: number;
  gadgetProductId: string;
  laptopProductId: string;
  assuranceFeePerUnit?: number | null;
}): string {
  const fixedPlan = resolveAssurancePlanByFeePerUnit({
    assuranceFeePerUnit: options.assuranceFeePerUnit,
    insuredValue: options.insuredValue,
    isLaptop: options.isLaptop,
  });
  if (fixedPlan) {
    return fixedPlan.mycoverProductId;
  }

  if (
    options.isLaptop &&
    Number.isFinite(options.insuredValue) &&
    options.insuredValue < GADGET_COVER_V2_MIN_VALUE_NGN
  ) {
    return options.laptopProductId;
  }

  return options.gadgetProductId;
}
