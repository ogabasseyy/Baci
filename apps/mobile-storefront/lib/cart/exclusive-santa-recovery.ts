import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import {
  type ExclusiveOfferRecoveryMeta,
  pendingCartBodySchema,
  type SantaCleanupRecoveryMeta,
  santaCleanupRecoverySchema,
} from '@/schemas/cart-pending-request';
import type { CartItem } from '@/stores/cart-store.types';

export interface ExclusiveSantaAddOffer {
  item: Omit<CartItem, 'id'>;
  currency: string;
}

export interface ExclusiveSantaBeforeFence {
  cartId: string;
  merchantId: string;
  version: number;
  lineIds: readonly string[];
  hasProduct: boolean;
}

export interface PersistedSantaCleanup {
  cartId: string;
  expectedVersion: number;
  receipt: CartSnapshot;
  line: CartLine;
}

/** Builds durable recovery metadata persisted alongside an exclusive Santa add command. */
export function buildExclusiveOfferRecoveryMeta(
  offer: ExclusiveSantaAddOffer,
  before: CartSnapshot
): ExclusiveOfferRecoveryMeta | null {
  const catalogUnitPriceMinor = exactSantaMinorUnits(offer.item.price);
  const offeredUnitPriceMinor = exactSantaMinorUnits(
    offer.item.negotiatedPrice ?? offer.item.price
  );
  if (catalogUnitPriceMinor === null || offeredUnitPriceMinor === null) {
    return null;
  }
  return {
    productId: offer.item.product_id,
    currency: offer.currency,
    catalogUnitPriceMinor,
    offeredUnitPriceMinor,
    discounted: offer.item.negotiatedPrice !== undefined,
    beforeLineIds: before.lines.map((line) => line.id),
  };
}

/** Extracts durable exclusive-add metadata and before-fence from a persisted pending body. */
export function extractPersistedExclusiveAdd(
  pendingBody: unknown,
  merchantId: string
): {
  meta: ExclusiveOfferRecoveryMeta;
  before: ExclusiveSantaBeforeFence;
} | null {
  const parsed = pendingCartBodySchema.safeParse(pendingBody);
  if (
    !parsed.success ||
    parsed.data.kind !== 'command' ||
    !parsed.data.exclusiveOffer
  ) {
    return null;
  }
  return {
    meta: parsed.data.exclusiveOffer,
    before: {
      cartId: parsed.data.cartId,
      merchantId,
      version: parsed.data.input.expectedVersion,
      lineIds: parsed.data.exclusiveOffer.beforeLineIds,
      hasProduct: false,
    },
  };
}

/** Builds durable recovery metadata persisted alongside a Santa compensating remove command. */
export function buildSantaCleanupRecoveryMeta(
  receipt: CartSnapshot,
  line: CartLine
): SantaCleanupRecoveryMeta | null {
  const parsed = santaCleanupRecoverySchema.safeParse({
    merchantId: receipt.merchantId,
    currency: receipt.currency,
    ...(receipt.checkoutSessionId !== undefined
      ? { checkoutSessionId: receipt.checkoutSessionId }
      : {}),
    line,
  });
  return parsed.success ? parsed.data : null;
}

/** Extracts durable Santa cleanup fence from a persisted remove pending body. */
export function extractPersistedSantaCleanup(
  pendingBody: unknown
): PersistedSantaCleanup | null {
  const parsed = pendingCartBodySchema.safeParse(pendingBody);
  if (
    !parsed.success ||
    parsed.data.kind !== 'command' ||
    parsed.data.input.command.type !== 'remove' ||
    !parsed.data.santaCleanup
  ) {
    return null;
  }
  const sc = parsed.data.santaCleanup;
  const line: CartLine = sc.line;
  const receipt: CartSnapshot = {
    cartId: parsed.data.cartId,
    merchantId: sc.merchantId,
    state: 'active',
    version: parsed.data.input.expectedVersion,
    lines: [line],
    currency: sc.currency,
    subtotalMinor: line.lineTotalMinor,
    totalMinor: line.lineTotalMinor,
    estimatedTotals: false,
    expiresAt: '',
    ...(sc.checkoutSessionId !== undefined
      ? { checkoutSessionId: sc.checkoutSessionId }
      : {}),
  };
  return {
    cartId: parsed.data.cartId,
    expectedVersion: parsed.data.input.expectedVersion,
    receipt,
    line,
  };
}
