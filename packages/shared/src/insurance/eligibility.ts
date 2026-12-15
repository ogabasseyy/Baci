export const DEFAULT_ASSURANCE_RATE = 0.05;
export const GADGET_COVER_V2_MIN_VALUE_NGN = 100_000;
export const LAPTOP_COVER_BASIC_MIN_VALUE_NGN = 10_000;

export interface AssuranceItemLike {
  brand?: string | null;
  category?: string | null;
  categorySlug?: string | null;
  category_slug?: string | null;
  isQuizGift?: boolean | null;
  minOrderValue?: number | null;
  name?: string | null;
  negotiatedPrice?: number | null;
  price?: number | null;
  quizAwardId?: string | null;
  quizVoucherToken?: string | null;
  voucher_award_id?: string | null;
  voucher_token?: string | null;
}

const ACCESSORY_CATEGORY_SLUGS = new Set([
  'accessories',
  'accesories',
  'gaming-accessories',
  'phone-accessories',
  'laptop-accessories',
  'tablet-accessories',
  'cases',
  'cases-covers',
  'chargers',
  'cables',
  'screen-protectors',
  'power-banks',
  'powerbanks',
  'adapters',
  'stands',
  'mounts',
  'bags',
  'sleeves',
  'straps',
  'audio-accessories',
]);

const ACCESSORY_NAME_PATTERNS: readonly RegExp[] = [
  /\b(?:phone\s+|laptop\s+|ipad\s+|tablet\s+|macbook\s+|airpods?\s+)?case\b/i,
  /\bpouch(?:es)?\b/i,
  /\b(?:protective\s+|silicone\s+|leather\s+|keyboard\s+)?cover\b/i,
  /\btempered\s+glass\b/i,
  /\bscreen\s+protector\b/i,
  /\b(?:wall\s+|car\s+|wireless\s+|fast\s+|magsafe\s+)?charger\b/i,
  /\badapter\b/i,
  /\b(?:usb(?:-?[ac])?\s+|lightning\s+|charging\s+|data\s+)?cable\b/i,
  /\bcord\b/i,
  /\bpower\s*bank\b/i,
  /\b(?:usb\s+)?hub\b/i,
  /\bdock(?:ing\s+station)?\b/i,
  /\bsleeve\b/i,
  /\b(?:laptop\s+|carry\s+|messenger\s+|sling\s+)?bag\b/i,
  /\bbackpack\b/i,
  /\b(?:watch\s+)?strap\b/i,
  /\b(?:watch\s+)?band\b/i,
  /\b(?:car\s+|desk\s+|phone\s+)?mount\b/i,
  /\bholder\b/i,
  /\bplug\b/i,
  /\btripod\b/i,
  /\bgimbal\b/i,
  /\bring\s*light\b/i,
  /\bselfie\s*stick\b/i,
  /\bdongle\b/i,
  /\bconverter\b/i,
  /\bskin\b/i,
  /\bfolio\b/i,
  /\bmouse\s*pad\b/i,
  /\bear\s*tips?\b/i,
  /\bstylus\s+tips?\b/i,
  /\blanyard\b/i,
];

const LAPTOP_PATTERNS: readonly RegExp[] = [
  /\bmacbook\b/i,
  /\blaptop\b/i,
  /\bultrabook\b/i,
  /\bchromebook\b/i,
  /\bnotebook\b/i,
  /\bthinkpad\b/i,
  /\bideapad\b/i,
  /\bpavilion\b/i,
  /\benvy\b/i,
  /\bspectre\b/i,
  /\belitebook\b/i,
  /\bprobook\b/i,
  /\blatitude\b/i,
  /\bxps\s*\d/i,
  /\bzenbook\b/i,
  /\bvivobook\b/i,
  /\baspire\b/i,
  /\bsurface\s+laptop\b/i,
];

function normalizeSlug(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getEffectiveUnitPrice(item: AssuranceItemLike): number {
  const candidate = item.negotiatedPrice ?? item.price;
  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : 0;
}

export function isQuizGiftItem(item: AssuranceItemLike): boolean {
  return Boolean(
    item.isQuizGift ||
      item.quizVoucherToken ||
      item.quizAwardId ||
      item.voucher_token ||
      item.voucher_award_id
  );
}

export function isAccessoryOrGiftItem(item: AssuranceItemLike): boolean {
  if (isQuizGiftItem(item)) {
    return true;
  }

  const categorySlugs = [
    normalizeSlug(item.categorySlug),
    normalizeSlug(item.category_slug),
    normalizeSlug(item.category),
  ].filter(Boolean);

  if (
    categorySlugs.some(
      (slug) => ACCESSORY_CATEGORY_SLUGS.has(slug) || slug.includes('accessor')
    )
  ) {
    return true;
  }

  const name = (item.name ?? '').trim();
  if (!name) {
    return false;
  }

  return ACCESSORY_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

export function isLaptopAssuranceItem(item: AssuranceItemLike): boolean {
  if (isAccessoryOrGiftItem(item)) {
    return false;
  }

  const categoryText = [item.category, item.categorySlug, item.category_slug]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/\blaptops?\b|\bcomputers?\b|\bmacbooks?\b/.test(categoryText)) {
    return true;
  }

  const name = (item.name ?? '').trim();
  return LAPTOP_PATTERNS.some((pattern) => pattern.test(name));
}

export function getAssuranceMinOrderValue(item: AssuranceItemLike): number {
  const productMin = isLaptopAssuranceItem(item)
    ? LAPTOP_COVER_BASIC_MIN_VALUE_NGN
    : GADGET_COVER_V2_MIN_VALUE_NGN;
  const merchantMin =
    typeof item.minOrderValue === 'number' &&
    Number.isFinite(item.minOrderValue) &&
    item.minOrderValue > 0
      ? item.minOrderValue
      : 0;
  return Math.max(productMin, merchantMin);
}

export function isAssuranceEligibleItem(item: AssuranceItemLike): boolean {
  if (isAccessoryOrGiftItem(item)) {
    return false;
  }

  const unitPrice = getEffectiveUnitPrice(item);
  if (unitPrice <= 0) {
    return false;
  }

  return unitPrice >= getAssuranceMinOrderValue(item);
}

export {
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  resolveAssuranceMyCoverProductId,
} from './device-classification';
