import { compareOrderIdempotencyText } from './compare-order-idempotency-text';

type IdempotencyItem = {
  assurance_fee?: number;
  condition?: string;
  has_assurance?: boolean;
  offer_id?: string;
  offerId?: string;
  price: number;
  product_id?: string;
  productId?: string;
  quantity: number;
  variant_id?: string;
  variantId?: string;
  variant_attributes?: Record<string, string>;
  variantAttributes?: Record<string, string>;
  variant_name?: string;
  variantName?: string;
};

export type OrderIdempotencyPayloadInput = {
  airport_type?: string | null;
  customer_email: string;
  customer_name: string;
  customer_phone?: string | null;
  delivery_method?: string | null;
  discount_amount?: number;
  discount_code?: string | null;
  gift_wrapping_fee?: number;
  invoice_due_days?: number | null;
  items: readonly IdempotencyItem[];
  merchant_id: string;
  payment_method?: string | null;
  savings_amount?: number | null;
  savings_goal_id?: string | null;
  selected_quote_id?: string | null;
  shipping_address?: {
    address?: string | null;
    city?: string | null;
    latitude?: number;
    longitude?: number;
    state?: string | null;
  } | null;
  shared_cart?: {
    cart_id?: string | null;
    cart_version?: number | null;
    checkout_generation?: number | null;
    checkout_session_id?: string | null;
  } | null;
  shipping_fee?: number;
  shipping_provider?: string | null;
  shipping_rate_id?: string | null;
  tax_amount?: number;
  use_savings_credit?: boolean;
  use_wallet_credit?: boolean;
  wallet_amount?: number;
};

export type OrderIdempotencyItemSort = 'codepoint' | 'locale';

export type BuildOrderIdempotencyPayloadOptions = {
  itemSort?: OrderIdempotencyItemSort;
};

function itemTextCompare(sort: OrderIdempotencyItemSort) {
  return sort === 'locale'
    ? compareOrderIdempotencyText.locale
    : compareOrderIdempotencyText.codePoints;
}

function normalizeText(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeNumber(value: number | null | undefined) {
  return Number.isFinite(value) ? Number(value) : 0;
}

function normalizeAttributes(
  attributes: Record<string, string> | null | undefined,
  compareText: (left: string, right: string) => number
) {
  if (!attributes) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(attributes)
      .map(([key, value]) => [normalizeText(key), normalizeText(value)])
      .sort(([left], [right]) => compareText(left, right))
  );
}

function stableStringify(
  value: unknown,
  compareText: (left: string, right: string) => number
): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry, compareText)).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => compareText(left, right))
      .map(
        ([key, entry]) =>
          `${JSON.stringify(key)}:${stableStringify(entry, compareText)}`
      )
      .join(',')}}`;
  }

  return JSON.stringify(value);
}

function normalizeItems(
  items: readonly IdempotencyItem[],
  compareText: (left: string, right: string) => number
) {
  return items
    .map((item) => ({
      assurance_fee: normalizeNumber(item.assurance_fee),
      condition: normalizeText(item.condition),
      has_assurance: Boolean(item.has_assurance),
      // Two offers can share one condition, so the offer id must join the
      // hash or an Idempotency-Key reuse across offers replays the original
      // order. Omit when empty (undefined, so JSON.stringify drops the key)
      // to keep the hash byte-identical for pre-offer orders.
      offer_id: normalizeText(item.offer_id ?? item.offerId) || undefined,
      price: normalizeNumber(item.price),
      product_id: normalizeText(item.product_id ?? item.productId),
      quantity: normalizeNumber(item.quantity),
      variant_attributes: normalizeAttributes(
        item.variant_attributes ?? item.variantAttributes,
        compareText
      ),
      variant_id: normalizeText(item.variant_id ?? item.variantId),
      variant_name: normalizeText(item.variant_name ?? item.variantName),
    }))
    .sort((left, right) => {
      const productComparison = compareText(left.product_id, right.product_id);
      if (productComparison !== 0) {
        return productComparison;
      }

      const variantComparison = compareText(left.variant_id, right.variant_id);
      if (variantComparison !== 0) {
        return variantComparison;
      }

      const offerComparison = compareText(
        left.offer_id ?? '',
        right.offer_id ?? ''
      );
      if (offerComparison !== 0) {
        return offerComparison;
      }

      const variantNameComparison = compareText(
        left.variant_name,
        right.variant_name
      );
      if (variantNameComparison !== 0) {
        return variantNameComparison;
      }

      const conditionComparison = compareText(left.condition, right.condition);
      if (conditionComparison !== 0) {
        return conditionComparison;
      }

      if (left.quantity !== right.quantity) {
        return left.quantity - right.quantity;
      }

      if (left.price !== right.price) {
        return left.price - right.price;
      }

      if (left.assurance_fee !== right.assurance_fee) {
        return left.assurance_fee - right.assurance_fee;
      }

      if (left.has_assurance !== right.has_assurance) {
        return left.has_assurance ? 1 : -1;
      }

      return compareText(
        stableStringify(left.variant_attributes, compareText),
        stableStringify(right.variant_attributes, compareText)
      );
    });
}

export function buildOrderIdempotencyPayload(
  input: OrderIdempotencyPayloadInput,
  options?: BuildOrderIdempotencyPayloadOptions
) {
  const { latitude, longitude } = input.shipping_address ?? {};
  const hasQuoteLessPin =
    !normalizeText(input.selected_quote_id) &&
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180;
  return {
    // JSON.stringify preserves insertion order, so keep hash-significant keys
    // alphabetical to prevent accidental changes during maintenance.
    airport_type: normalizeText(input.airport_type) || undefined,
    customer_email: normalizeText(input.customer_email),
    customer_name: normalizeText(input.customer_name),
    customer_phone: normalizeText(input.customer_phone),
    delivery_method: normalizeText(input.delivery_method) || undefined,
    discount_amount: normalizeNumber(input.discount_amount),
    discount_code: normalizeText(input.discount_code) || null,
    gift_wrapping_fee: normalizeNumber(input.gift_wrapping_fee),
    invoice_due_days:
      typeof input.invoice_due_days === 'number' &&
      Number.isFinite(input.invoice_due_days)
        ? input.invoice_due_days
        : undefined,
    items: normalizeItems(
      input.items,
      itemTextCompare(options?.itemSort ?? 'codepoint')
    ),
    merchant_id: normalizeText(input.merchant_id),
    savings_amount: normalizeNumber(input.savings_amount),
    savings_goal_id: normalizeText(input.savings_goal_id) || null,
    selected_quote_id: normalizeText(input.selected_quote_id) || null,
    // Bound shared-cart checkouts hash their reviewed cart identity:
    // without it, a second cart reusing the key with identical order
    // fields would replay the first cart's order. Omitted entirely
    // for unbound checkouts so their hashes stay byte-identical.
    shared_cart: input.shared_cart
      ? {
          cart_id: normalizeText(input.shared_cart.cart_id),
          cart_version: normalizeNumber(input.shared_cart.cart_version),
          checkout_generation: normalizeNumber(
            input.shared_cart.checkout_generation
          ),
          checkout_session_id: normalizeText(
            input.shared_cart.checkout_session_id
          ),
        }
      : undefined,
    shipping_address: {
      address: normalizeText(input.shipping_address?.address),
      city: normalizeText(input.shipping_address?.city),
      // A selected quote already binds its destination. Quote-less orders
      // must bind their own pin; omit absent pins to preserve old hash bytes.
      latitude: hasQuoteLessPin ? latitude : undefined,
      longitude: hasQuoteLessPin ? longitude : undefined,
      state: normalizeText(input.shipping_address?.state),
    },
    shipping_fee: normalizeNumber(input.shipping_fee),
    shipping_provider: normalizeText(input.shipping_provider),
    // Merchant-rate orders null shipping_provider/selected_quote_id, so the rate
    // id is the only distinguishing field between two same-priced merchant rates
    // (e.g. two same-fee pickup locations). Omit it when empty (undefined, so
    // JSON.stringify drops the key entirely) to keep the hash byte-identical for
    // carrier-quote, pickup/airport, and mobile checkouts that never send it.
    shipping_rate_id: normalizeText(input.shipping_rate_id) || undefined,
    tax_amount: normalizeNumber(input.tax_amount),
    use_savings_credit: Boolean(input.use_savings_credit),
    use_wallet_credit: Boolean(input.use_wallet_credit),
    wallet_amount: normalizeNumber(input.wallet_amount),
  };
}
