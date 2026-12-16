export type VerifiedCartCondition = 'used' | 'new' | 'open_box' | 'refurbished';

export interface VerifiedCartBinding {
  cartId: string;
  version: number;
}

export interface VerifiedCartAddRecord {
  operationId: string;
  merchantId: string;
  epoch: string | null;
  createdAt: number;
  productId: string;
  slug: string;
  name: string;
  variantId: string;
  attributes: Record<string, string>;
  condition?: VerifiedCartCondition;
  price: number;
  image: string;
  binding: VerifiedCartBinding | null;
}

const UUID_PATTERN =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
const GUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const ALLOWED_CONDITIONS = new Set<VerifiedCartCondition>([
  'used',
  'new',
  'open_box',
  'refurbished',
]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'operationId',
  'merchantId',
  'epoch',
  'createdAt',
  'productId',
  'slug',
  'name',
  'variantId',
  'attributes',
  'condition',
  'price',
  'image',
  'binding',
]);

const ALLOWED_BINDING_KEYS = new Set(['cartId', 'version']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseBinding(value: unknown): VerifiedCartBinding | null | undefined {
  if (value === null) {
    return null;
  }
  if (!isPlainRecord(value)) {
    return undefined;
  }
  const keys = Object.keys(value);
  if (
    keys.length !== ALLOWED_BINDING_KEYS.size ||
    keys.some((key) => !ALLOWED_BINDING_KEYS.has(key))
  ) {
    return undefined;
  }
  const { cartId, version } = value;
  if (
    typeof cartId !== 'string' ||
    !GUID_PATTERN.test(cartId) ||
    !isPositiveSafeInt(version)
  ) {
    return undefined;
  }
  return { cartId, version };
}

function parseAttributes(value: unknown): Record<string, string> | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  const attributes: Record<string, string> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (
      key === '__proto__' ||
      key.length > 80 ||
      typeof entryValue !== 'string' ||
      entryValue.length > 256
    ) {
      return null;
    }
    attributes[key] = entryValue;
  }
  return attributes;
}

/**
 * Zero-dependency validator matching `verifiedCartAddSchema` so the always-mounted
 * `storefront-cart-provider.tsx` static import graph never ships `zod` in initial
 * `<head>` LCP JavaScript.
 */
export function parseVerifiedCartAdd(
  input: unknown
): VerifiedCartAddRecord | null {
  if (!isPlainRecord(input)) {
    return null;
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return null;
    }
  }

  const {
    operationId,
    merchantId,
    epoch,
    createdAt,
    productId,
    slug,
    name,
    variantId,
    attributes: rawAttributes,
    condition,
    price,
    image,
    binding: rawBinding,
  } = input;

  if (
    typeof operationId !== 'string' ||
    !UUID_PATTERN.test(operationId) ||
    typeof merchantId !== 'string' ||
    !GUID_PATTERN.test(merchantId) ||
    !(epoch === null || (typeof epoch === 'string' && epoch.length <= 80)) ||
    !isPositiveSafeInt(createdAt) ||
    typeof productId !== 'string' ||
    !GUID_PATTERN.test(productId) ||
    typeof slug !== 'string' ||
    slug.length < 1 ||
    slug.length > 300 ||
    typeof name !== 'string' ||
    name.length < 1 ||
    name.length > 300 ||
    typeof variantId !== 'string' ||
    !GUID_PATTERN.test(variantId) ||
    typeof price !== 'number' ||
    !Number.isFinite(price) ||
    price <= 0 ||
    typeof image !== 'string' ||
    image.length > 2048 ||
    !Object.hasOwn(input, 'epoch') ||
    !Object.hasOwn(input, 'binding')
  ) {
    return null;
  }

  if (
    condition !== undefined &&
    (typeof condition !== 'string' ||
      !ALLOWED_CONDITIONS.has(condition as VerifiedCartCondition))
  ) {
    return null;
  }

  const attributes = parseAttributes(rawAttributes);
  const binding = parseBinding(rawBinding);
  if (!attributes || binding === undefined) {
    return null;
  }

  return {
    operationId,
    merchantId,
    epoch,
    createdAt,
    productId,
    slug,
    name,
    variantId,
    attributes,
    ...(condition !== undefined
      ? { condition: condition as VerifiedCartCondition }
      : {}),
    price,
    image,
    binding,
  };
}
