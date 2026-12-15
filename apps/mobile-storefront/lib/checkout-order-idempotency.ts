import * as Crypto from 'expo-crypto';

export interface MobileCheckoutIdempotencyState {
  checkoutFingerprint: string;
  key: string;
}

interface MobileCheckoutIdempotencyRef {
  current: MobileCheckoutIdempotencyState | null;
}

interface MobileCheckoutIdempotencyItem {
  assuranceFee?: number | null;
  condition?: string | null;
  hasAssurance?: boolean | null;
  id: string;
  offerId?: string | null;
  price: number;
  productId?: string | null;
  quantity: number;
  variantAttributes?: Record<string, string> | null;
  variantId?: string | null;
  variantName?: string | null;
}

interface MobileCheckoutIdempotencyInput {
  customerEmail: string;
  customerName: string;
  customerPhone: string;
  deliveryMethod: string;
  discountAmount?: number | null;
  discountCode?: string | null;
  items: readonly MobileCheckoutIdempotencyItem[];
  savingsAmount?: number | null;
  savingsGoalId?: string | null;
  selectedQuoteId?: string | null;
  shippingRateId?: string | null;
  shippingAddress: {
    address: string;
    city: string;
    firstName: string;
    lastName: string;
    notes?: string | null;
    state: string;
  };
  shippingFee: number;
  shippingProvider?: string | null;
  subtotal: number;
  taxAmount?: number | null;
  walletAmount?: number | null;
}

export interface MobileCheckoutOrderItemInput {
  condition?: string;
  image_url?: string;
  name: string;
  negotiatedPrice?: number;
  price: number;
  product_id: string;
  quantity: number;
  variant_attributes?: Record<string, string>;
  variant_id?: string;
  variant_name?: string;
  hasAssurance?: boolean;
  assuranceRate?: number;
}

export interface MobileCheckoutOrderItemPayload {
  id: string;
  product_id: string;
  name: string;
  quantity: number;
  price: number;
  /** Raw product condition enum — must survive to /api/orders for quiz voucher
   * lines, where it is compared against the value signed into the token. */
  condition?: string;
  image_url?: string;
  variant_id?: string;
  /** Exact condition-offer id: two offers can share one condition. */
  offer_id?: string;
  variant_name?: string;
  variant_attributes?: Record<string, string>;
  has_assurance: boolean;
  assurance_fee: number;
  voucher_token?: string;
  voucher_award_id?: string;
  /** Stable canonical cart line id, present only for shared-cart orders. */
  cart_line_id?: string;
}

function normalizeString(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeNumber(value: number | null | undefined) {
  return Number.isFinite(value) ? Number(value) : 0;
}

function normalizeAttributes(
  attributes: Record<string, string> | null | undefined
) {
  if (!attributes) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(attributes)
      .map(([key, value]) => [normalizeString(key), normalizeString(value)])
      .sort(([left], [right]) => left.localeCompare(right))
  );
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
      .join(',')}}`;
  }

  return JSON.stringify(value);
}

export function buildMobileCheckoutFingerprint(
  input: MobileCheckoutIdempotencyInput
) {
  const items = input.items
    .map((item) => ({
      assuranceFee: normalizeNumber(item.assuranceFee),
      condition: normalizeString(item.condition),
      hasAssurance: Boolean(item.hasAssurance),
      id: normalizeString(item.id),
      // Two offers can share one condition: without the offer id, reusing a
      // checkout across offers yields the same fingerprint and replays the
      // original key. Omit when empty so legacy fingerprints stay identical.
      offerId: normalizeString(item.offerId) || undefined,
      price: normalizeNumber(item.price),
      productId: normalizeString(item.productId ?? item.id),
      quantity: normalizeNumber(item.quantity),
      variantAttributes: normalizeAttributes(item.variantAttributes),
      variantId: normalizeString(item.variantId),
      variantName: normalizeString(item.variantName),
    }))
    .sort((left, right) => {
      const comparisons = [
        left.productId.localeCompare(right.productId),
        left.variantId.localeCompare(right.variantId),
        (left.offerId ?? '').localeCompare(right.offerId ?? ''),
        left.id.localeCompare(right.id),
        left.quantity - right.quantity,
        left.price - right.price,
        left.assuranceFee - right.assuranceFee,
        Number(left.hasAssurance) - Number(right.hasAssurance),
        left.condition.localeCompare(right.condition),
        left.variantName.localeCompare(right.variantName),
        stableStringify(left.variantAttributes).localeCompare(
          stableStringify(right.variantAttributes)
        ),
      ];

      return comparisons.find((comparison) => comparison !== 0) ?? 0;
    });

  return JSON.stringify({
    customerEmail: normalizeString(input.customerEmail),
    customerName: normalizeString(input.customerName),
    customerPhone: normalizeString(input.customerPhone),
    deliveryMethod: normalizeString(input.deliveryMethod),
    discountAmount: normalizeNumber(input.discountAmount),
    // Stable code identity so two equal-amount codes never collide on retry.
    discountCode: normalizeString(input.discountCode) || null,
    items,
    savingsAmount: normalizeNumber(input.savingsAmount),
    savingsGoalId: normalizeString(input.savingsGoalId),
    selectedQuoteId: normalizeString(input.selectedQuoteId),
    shippingRateId: normalizeString(input.shippingRateId),
    shippingAddress: {
      address: normalizeString(input.shippingAddress.address),
      city: normalizeString(input.shippingAddress.city),
      firstName: normalizeString(input.shippingAddress.firstName),
      lastName: normalizeString(input.shippingAddress.lastName),
      notes: normalizeString(input.shippingAddress.notes),
      state: normalizeString(input.shippingAddress.state),
    },
    shippingFee: normalizeNumber(input.shippingFee),
    shippingProvider: normalizeString(input.shippingProvider),
    subtotal: normalizeNumber(input.subtotal),
    taxAmount: normalizeNumber(input.taxAmount),
    walletAmount: normalizeNumber(input.walletAmount),
  });
}

function calcAssuranceFeeMinor(
  item: MobileCheckoutOrderItemInput,
  qty: number,
  defaultRate: number
): number {
  if (!item.hasAssurance) return 0;
  const minor = Math.round((item.negotiatedPrice ?? item.price) * 100);
  return Math.round(minor * qty * (item.assuranceRate ?? defaultRate));
}

export function buildMobileCheckoutOrderItems(
  items: readonly MobileCheckoutOrderItemInput[],
  defaultAssuranceRate = 0.05
): MobileCheckoutOrderItemPayload[] {
  return items.flatMap((item) => {
    const hasAssurance = Boolean(item.hasAssurance);
    const split =
      hasAssurance && item.quantity > 1
        ? Math.max(1, Math.trunc(item.quantity))
        : 1;
    const unitQty = split > 1 ? 1 : item.quantity;
    const payload: MobileCheckoutOrderItemPayload = {
      id: item.product_id,
      product_id: item.product_id,
      name: item.name,
      quantity: unitQty,
      price: item.negotiatedPrice ?? item.price,
      condition: item.condition,
      image_url: item.image_url,
      variant_id: item.variant_id,
      variant_name: item.variant_name,
      variant_attributes: item.variant_attributes,
      has_assurance: hasAssurance,
      assurance_fee:
        calcAssuranceFeeMinor(item, unitQty, defaultAssuranceRate) / 100,
    };
    return Array.from({ length: split }, () => ({ ...payload }));
  });
}

export function calculateMobileCheckoutAssuranceFee(
  items: readonly MobileCheckoutOrderItemInput[],
  defaultAssuranceRate = 0.05
) {
  const totalMinor = items.reduce(
    (sum, item) =>
      sum + calcAssuranceFeeMinor(item, item.quantity, defaultAssuranceRate),
    0
  );
  return totalMinor / 100;
}

export function buildMobileCheckoutOrderFingerprint({
  items,
  ...input
}: Omit<MobileCheckoutIdempotencyInput, 'items'> & {
  items: readonly MobileCheckoutOrderItemPayload[];
}) {
  return buildMobileCheckoutFingerprint({
    ...input,
    items: items.map((item) => ({
      assuranceFee: item.assurance_fee,
      condition: item.condition,
      hasAssurance: item.has_assurance,
      id: item.id,
      offerId: item.offer_id,
      price: item.price,
      productId: item.product_id,
      quantity: item.quantity,
      variantAttributes: item.variant_attributes,
      variantId: item.variant_id,
      variantName: item.variant_name,
    })),
  });
}

export function getMobileCheckoutIdempotencyKey(
  ref: MobileCheckoutIdempotencyRef,
  checkoutFingerprint: string
) {
  if (ref.current?.checkoutFingerprint === checkoutFingerprint) {
    return ref.current.key;
  }

  const key = Crypto.randomUUID();
  ref.current = { checkoutFingerprint, key };
  return key;
}

export function clearMobileCheckoutIdempotencyKey(
  ref: MobileCheckoutIdempotencyRef,
  checkoutFingerprint?: string
) {
  if (
    checkoutFingerprint &&
    ref.current?.checkoutFingerprint !== checkoutFingerprint
  ) {
    return;
  }

  ref.current = null;
}
