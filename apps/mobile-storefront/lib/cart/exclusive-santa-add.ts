import { type CartSnapshot, findUnchangedCartLine } from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import {
  type ExclusiveOfferRecoveryMeta,
  pendingCartBodySchema,
} from '@/schemas/cart-pending-request';
import type { CartItem } from '@/stores/cart-store.types';
import type { createCartCommandCoordinator } from './command-coordinator';
import { NativeCartError } from './shared-cart-client';

export const MAX_TRANSIENT_CLEANUP_RETRIES = 2;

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

export interface ExclusiveSantaAddDeps {
  accept(next: CartSnapshot): Promise<void>;
  coordinator: ReturnType<typeof createCartCommandCoordinator>;
  getSnapshot(): CartSnapshot | null;
  newOperationId(): string;
  refresh(): Promise<void>;
}

/** Transient/indeterminate errors retain the pending receipt and may be recovered. */
export function isTransientCleanupError(error: unknown): boolean {
  return (
    error instanceof NativeCartError &&
    (error.indeterminate ||
      error.code === 'temporarily_unavailable' ||
      error.code === 'rate_limited')
  );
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

function receiptMatchesExclusiveMeta(
  next: CartSnapshot,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence
) {
  const matching = next.lines.filter(
    (line) => line.item.productId === meta.productId
  );
  const added = matching[0];
  if (
    next.cartId !== before.cartId ||
    next.merchantId !== before.merchantId ||
    next.currency !== meta.currency ||
    next.version !== before.version + 1 ||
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

/** Verifies an exclusive Santa add receipt against durable or in-memory offer terms. */
export async function acceptExclusiveSantaReceipt(
  deps: ExclusiveSantaAddDeps,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence,
  next: CartSnapshot
): Promise<void> {
  const { added, ownAdd, priceOk } = receiptMatchesExclusiveMeta(
    next,
    meta,
    before
  );
  if (!ownAdd || !added) {
    await deps.refresh();
    throw new NativeCartError('invalid_item');
  }
  if (priceOk) {
    await deps.accept(next);
    return;
  }

  let expectedVersion = next.version;
  let conflictAttempt = 0;
  let transientAttempt = 0;
  let recoveringPending = false;
  for (;;) {
    let restored: CartSnapshot | null;
    try {
      restored = recoveringPending
        ? await deps.coordinator.recover()
        : await deps.coordinator.command(before.cartId, {
            operationId: deps.newOperationId(),
            expectedVersion,
            command: { type: 'remove', lineId: added.id },
          });
    } catch (error) {
      if (
        isTransientCleanupError(error) &&
        transientAttempt < MAX_TRANSIENT_CLEANUP_RETRIES &&
        typeof deps.coordinator.recover === 'function'
      ) {
        transientAttempt += 1;
        recoveringPending = true;
        continue;
      }
      if (
        !(error instanceof NativeCartError) ||
        error.indeterminate ||
        error.code !== 'version_conflict'
      ) {
        throw error;
      }
      recoveringPending = false;
      await deps.refresh();
      const latest = deps.getSnapshot();
      // A shopper may have edited or moved the line while the remove was
      // in flight. Only retry once, from a newer confirmed cart.
      if (
        conflictAttempt > 0 ||
        !latest ||
        latest.version <= expectedVersion ||
        !findUnchangedCartLine(latest, next, added)
      ) {
        throw error;
      }
      expectedVersion = latest.version;
      conflictAttempt += 1;
      continue;
    }
    if (restored) {
      await deps.accept(restored);
    } else {
      await deps.refresh();
    }
    throw new NativeCartError('invalid_item');
  }
}

/** Verifies an exclusive Santa add receipt against offer terms or runs compensating removal. */
export async function acceptExclusiveSantaAdd(
  deps: ExclusiveSantaAddDeps,
  offer: ExclusiveSantaAddOffer,
  before: CartSnapshot,
  next: CartSnapshot
): Promise<void> {
  const meta = buildExclusiveOfferRecoveryMeta(offer, before);
  if (!meta) {
    await deps.refresh();
    throw new NativeCartError('invalid_item');
  }
  return acceptExclusiveSantaReceipt(
    deps,
    meta,
    {
      cartId: before.cartId,
      merchantId: before.merchantId,
      version: before.version,
      lineIds: before.lines.map((line) => line.id),
      hasProduct: before.lines.some(
        (line) => line.item.productId === offer.item.product_id
      ),
    },
    next
  );
}
