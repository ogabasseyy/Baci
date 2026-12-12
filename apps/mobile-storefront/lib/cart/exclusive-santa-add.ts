import type { CartSnapshot } from '@baci/shared/cart';
import type { ExclusiveOfferRecoveryMeta } from '@/schemas/cart-pending-request';
import {
  type ExclusiveSantaAddDeps,
  isTransientCleanupError,
  MAX_CLEANUP_CONFLICT_RETRIES,
  MAX_TRANSIENT_CLEANUP_RETRIES,
  readLatestSnapshot,
  resumeSantaCleanupAfterConflict,
  runSantaCleanupLoop,
} from './exclusive-santa-cleanup';
import {
  buildExclusiveOfferRecoveryMeta,
  type ExclusiveSantaAddOffer,
  type ExclusiveSantaBeforeFence,
  isExpiredOfferInFlightGrace,
  receiptMatchesExclusiveMeta,
} from './exclusive-santa-recovery';
import { NativeCartError } from './shared-cart-client';

export type { ExclusiveSantaAddDeps, ExclusiveSantaAddOffer };
export {
  isTransientCleanupError,
  MAX_CLEANUP_CONFLICT_RETRIES,
  MAX_TRANSIENT_CLEANUP_RETRIES,
  resumeSantaCleanupAfterConflict,
};

/** Reconciles an expired persisted exclusive Santa add without re-transmitting it. */
export async function reconcileExpiredExclusiveAdd(
  deps: ExclusiveSantaAddDeps,
  operationId: string,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence
): Promise<boolean> {
  const latest = await readLatestSnapshot(deps);
  if (!latest) throw new NativeCartError('temporarily_unavailable');
  if (
    latest.cartId === before.cartId &&
    latest.merchantId === before.merchantId &&
    (latest.version < before.version ||
      (latest.state === 'active' &&
        latest.version === before.version &&
        isExpiredOfferInFlightGrace(meta.expiresAt)))
  ) {
    throw new NativeCartError('temporarily_unavailable');
  }
  const { added, ownAdd, priceOk } = receiptMatchesExclusiveMeta(
    latest,
    meta,
    before,
    { source: 'snapshot', operationId }
  );
  if (ownAdd && priceOk && added) {
    deps.pinSantaLine?.(added.id);
    await deps.accept(latest);
    await deps.coordinator.clearPending?.(operationId);
    return true;
  }
  if (ownAdd && !priceOk && added) {
    await runSantaCleanupLoop(
      deps,
      before.cartId,
      latest,
      added,
      true,
      operationId
    );
  }
  await deps.coordinator.clearPending?.(operationId);
  await deps.accept(latest);
  throw new NativeCartError('invalid_item');
}

/** Verifies an exclusive Santa add receipt against durable or in-memory offer terms. */
export async function acceptExclusiveSantaReceipt(
  deps: ExclusiveSantaAddDeps,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence,
  next: CartSnapshot,
  pendingAddOperationId?: string
): Promise<void> {
  const { added, ownAdd, priceOk } = receiptMatchesExclusiveMeta(
    next,
    meta,
    before,
    { source: 'receipt', operationId: pendingAddOperationId }
  );
  if (!ownAdd || !added) {
    if (pendingAddOperationId) {
      await deps.coordinator.clearPending?.(pendingAddOperationId);
    }
    await deps.refresh();
    throw new NativeCartError('invalid_item');
  }
  if (priceOk) {
    deps.pinSantaLine?.(added.id);
    await deps.accept(next);
    if (pendingAddOperationId) {
      await deps.coordinator.clearPending?.(pendingAddOperationId);
    }
    return;
  }
  await runSantaCleanupLoop(
    deps,
    before.cartId,
    next,
    added,
    true,
    pendingAddOperationId
  );
}

/** Verifies an exclusive Santa add receipt against offer terms or runs compensating removal. */
export async function acceptExclusiveSantaAdd(
  deps: ExclusiveSantaAddDeps,
  offer: ExclusiveSantaAddOffer,
  before: CartSnapshot,
  next: CartSnapshot,
  pendingAddOperationId?: string
): Promise<void> {
  const meta = buildExclusiveOfferRecoveryMeta(offer, before);
  if (!meta) {
    if (pendingAddOperationId) {
      await deps.coordinator.clearPending?.(pendingAddOperationId);
    }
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
    next,
    pendingAddOperationId
  );
}
