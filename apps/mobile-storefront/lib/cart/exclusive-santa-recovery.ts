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
  expiresAt: string;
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

export const EXCLUSIVE_OFFER_IN_FLIGHT_GRACE_MS = 60_000;

export function isExclusiveOfferExpired(
  expiresAt: string,
  now = Date.now()
): boolean {
  return !(Date.parse(expiresAt) > now);
}

export function isExpiredOfferInFlightGrace(
  expiresAt: string,
  now = Date.now()
): boolean {
  const expiresMs = Date.parse(expiresAt);
  return (
    Number.isFinite(expiresMs) &&
    now < expiresMs + EXCLUSIVE_OFFER_IN_FLIGHT_GRACE_MS
  );
}

/** Tracks in-flight exclusive Santa adds so deferred recovery still enforces offer terms. */
export function createExclusiveAddTracker() {
  let pending: {
    operationId: string;
    offer: ExclusiveSantaAddOffer;
    before: CartSnapshot;
  } | null = null;

  return {
    track(
      operationId: string,
      offer: ExclusiveSantaAddOffer,
      before: CartSnapshot
    ) {
      pending = { operationId, offer, before };
    },
    clear(operationId: string) {
      if (pending?.operationId === operationId) {
        pending = null;
      }
    },
    consume(operationId: string) {
      if (pending?.operationId !== operationId) return null;
      const matched = pending;
      pending = null;
      return matched;
    },
  };
}

export function receiptMatchesExclusiveMeta(
  next: CartSnapshot,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence,
  evidence:
    | { source: 'snapshot'; operationId: string }
    | { source: 'receipt'; operationId?: string }
) {
  // Other shoppers may have added an ordinary sibling of the same product.
  // Check operation uniqueness across the entire snapshot before its product.
  const matching = next.lines.filter((line) =>
    evidence.source === 'snapshot'
      ? line.santaOperationId === evidence.operationId
      : line.item.productId === meta.productId
  );
  const added = matching[0];
  // A read after expiry is not an acknowledgement, even at version n+1.
  // Only the server's original operation ID can link it to this request.
  // Older direct command receipts may omit that field but cannot contradict it.
  const ownsLine =
    evidence.source === 'snapshot'
      ? next.version > before.version &&
        added?.isSantaOffer === true &&
        added.item.productId === meta.productId &&
        added.quantity === 1 &&
        added.voucherToken === undefined &&
        added.voucherAwardId === undefined
      : next.version === before.version + 1 &&
        (!added?.santaOperationId ||
          !evidence.operationId ||
          added.santaOperationId === evidence.operationId);
  if (
    next.cartId !== before.cartId ||
    next.merchantId !== before.merchantId ||
    next.currency !== meta.currency ||
    !ownsLine ||
    before.hasProduct ||
    matching.length !== 1 ||
    !added ||
    before.lineIds.includes(added.id) ||
    next.lines.some((line) => line !== added && line.id === added.id)
  ) {
    return { added: null, ownAdd: false, priceOk: false };
  }
  const receiptCatalogMinor =
    added.catalogUnitPriceMinor ??
    (meta.discounted ? undefined : added.unitPriceMinor);
  const priceOk =
    added.isSantaOffer === true &&
    added.quantity === 1 &&
    receiptCatalogMinor === meta.catalogUnitPriceMinor &&
    added.unitPriceMinor === meta.offeredUnitPriceMinor &&
    added.lineTotalMinor === meta.offeredUnitPriceMinor &&
    !added.voucherToken &&
    !added.voucherAwardId &&
    (meta.discounted
      ? added.negotiationStatus === 'accepted' &&
        added.negotiatedUnitPriceMinor === meta.offeredUnitPriceMinor
      : added.negotiationStatus === undefined &&
        added.negotiatedUnitPriceMinor === undefined);
  return { added, ownAdd: true, priceOk };
}

/** Builds durable recovery metadata persisted alongside an exclusive Santa add command. */
export function buildExclusiveOfferRecoveryMeta(
  offer: ExclusiveSantaAddOffer,
  before: CartSnapshot
): ExclusiveOfferRecoveryMeta | null {
  if (!Number.isFinite(Date.parse(offer.expiresAt))) {
    return null;
  }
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
    expiresAt: offer.expiresAt,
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
