import { type CartSnapshot, findUnchangedCartLine } from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import type { CartItem } from '@/stores/cart-store.types';
import type { createCartCommandCoordinator } from './command-coordinator';
import { NativeCartError } from './shared-cart-client';

export const MAX_TRANSIENT_CLEANUP_RETRIES = 2;

export interface ExclusiveSantaAddOffer {
  item: Omit<CartItem, 'id'>;
  currency: string;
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

/** Verifies an exclusive Santa add receipt against offer terms or runs compensating removal. */
export async function acceptExclusiveSantaAdd(
  deps: ExclusiveSantaAddDeps,
  offer: ExclusiveSantaAddOffer,
  before: CartSnapshot,
  next: CartSnapshot
): Promise<void> {
  const { item, currency } = offer;
  const matching = next.lines.filter(
    (line) => line.item.productId === item.product_id
  );
  const added = matching[0];
  // Only the next version of the same cart can prove that this add
  // created the line. Refresh through the active session if in doubt.
  if (
    next.cartId !== before.cartId ||
    next.merchantId !== before.merchantId ||
    next.currency !== currency ||
    next.version !== before.version + 1 ||
    matching.length !== 1 ||
    !added ||
    before.lines.some(
      (line) => line.id === added.id || line.item.productId === item.product_id
    ) ||
    next.lines.some((line) => line !== added && line.id === added.id)
  ) {
    await deps.refresh();
    throw new NativeCartError('invalid_item');
  }

  const offeredMinor = exactSantaMinorUnits(item.negotiatedPrice ?? item.price);
  const discounted = item.negotiatedPrice !== undefined;
  const receiptCatalogMinor =
    added.catalogUnitPriceMinor ??
    (discounted ? undefined : added.unitPriceMinor);
  if (
    added.quantity === 1 &&
    offeredMinor !== null &&
    receiptCatalogMinor === exactSantaMinorUnits(item.price) &&
    added.unitPriceMinor === offeredMinor &&
    added.lineTotalMinor === offeredMinor &&
    !added.voucherToken &&
    !added.voucherAwardId &&
    (discounted
      ? added.negotiationStatus === 'accepted' &&
        added.negotiatedUnitPriceMinor === offeredMinor
      : added.negotiationStatus === undefined &&
        added.negotiatedUnitPriceMinor === undefined)
  ) {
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
