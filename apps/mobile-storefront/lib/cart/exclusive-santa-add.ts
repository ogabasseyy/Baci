import {
  type CartLine,
  type CartSnapshot,
  findUnchangedCartLine,
} from '@baci/shared/cart';
import type { ExclusiveOfferRecoveryMeta } from '@/schemas/cart-pending-request';
import type { createCartCommandCoordinator } from './command-coordinator';
import {
  buildExclusiveOfferRecoveryMeta,
  buildSantaCleanupRecoveryMeta,
  type ExclusiveSantaAddOffer,
  type ExclusiveSantaBeforeFence,
  isExpiredOfferInFlightGrace,
  type PersistedSantaCleanup,
  receiptMatchesExclusiveMeta,
} from './exclusive-santa-recovery';
import { NativeCartError } from './shared-cart-client';

export type { ExclusiveSantaAddOffer };
export const MAX_TRANSIENT_CLEANUP_RETRIES = 2;
export const MAX_CLEANUP_CONFLICT_RETRIES = 3;
type Coordinator = ReturnType<typeof createCartCommandCoordinator>;

export interface ExclusiveSantaAddDeps {
  accept(next: CartSnapshot): Promise<void>;
  coordinator: Pick<Coordinator, 'command' | 'recover'> &
    Partial<Pick<Coordinator, 'clearPending' | 'stageCommand'>>;
  getSnapshot(): CartSnapshot | null;
  newOperationId(): string;
  pinSantaLine?(lineId: string): void;
  readLatest?(): Promise<CartSnapshot>;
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

async function runSantaCleanupLoop(
  deps: ExclusiveSantaAddDeps,
  cartId: string,
  initialReceipt: CartSnapshot,
  initialLine: CartLine,
  rejectWithInvalidItem: boolean,
  replaceOperationId?: string
): Promise<void> {
  let currentReceipt = initialReceipt;
  let currentLine = initialLine;
  let expectedVersion = initialReceipt.version;
  let conflictAttempt = 0;
  let transientAttempt = 0;
  let recoveringPending = false;
  let pendingReplaceOpId = replaceOperationId;
  for (;;) {
    let restored: CartSnapshot | null;
    try {
      if (recoveringPending) {
        restored = await deps.coordinator.recover();
      } else {
        const cleanupMeta = buildSantaCleanupRecoveryMeta(
          currentReceipt,
          currentLine
        );
        const payload = {
          operationId: deps.newOperationId(),
          expectedVersion,
          command: { type: 'remove' as const, lineId: currentLine.id },
        };
        const replaceOpId = pendingReplaceOpId;
        pendingReplaceOpId = undefined;
        const meta =
          cleanupMeta || replaceOpId
            ? {
                ...(cleanupMeta ? { santaCleanup: cleanupMeta } : {}),
                ...(replaceOpId ? { replaceOperationId: replaceOpId } : {}),
              }
            : undefined;
        restored = meta
          ? await deps.coordinator.command(cartId, payload, meta)
          : await deps.coordinator.command(cartId, payload);
      }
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
      const hasAdvancingVersion = Boolean(
        latest && latest.version > expectedVersion
      );
      const unchanged =
        latest && latest.version > expectedVersion
          ? findUnchangedCartLine(latest, currentReceipt, currentLine)
          : undefined;
      if (!latest || latest.version <= expectedVersion || !unchanged) {
        if (!rejectWithInvalidItem && hasAdvancingVersion) {
          return;
        }
        throw error;
      }
      currentReceipt = latest;
      currentLine = unchanged;
      expectedVersion = latest.version;
      if (conflictAttempt < MAX_CLEANUP_CONFLICT_RETRIES) {
        conflictAttempt += 1;
        continue;
      }
      const stagedMeta = buildSantaCleanupRecoveryMeta(latest, unchanged);
      if (stagedMeta && typeof deps.coordinator.stageCommand === 'function') {
        await deps.coordinator.stageCommand(
          cartId,
          {
            operationId: deps.newOperationId(),
            expectedVersion: latest.version,
            command: { type: 'remove', lineId: unchanged.id },
          },
          { santaCleanup: stagedMeta }
        );
      }
      throw error;
    }
    if (restored) {
      await deps.accept(restored);
    } else {
      await deps.refresh();
    }
    if (rejectWithInvalidItem) {
      throw new NativeCartError('invalid_item');
    }
    return;
  }
}

/** Reconciles an expired persisted exclusive Santa add without re-transmitting it. */
export async function reconcileExpiredExclusiveAdd(
  deps: ExclusiveSantaAddDeps,
  operationId: string,
  meta: ExclusiveOfferRecoveryMeta,
  before: ExclusiveSantaBeforeFence
): Promise<boolean> {
  let latest: CartSnapshot | null;
  if (deps.readLatest) {
    latest = await deps.readLatest();
  } else {
    await deps.refresh();
    latest = deps.getSnapshot();
  }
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
    true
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

/** Resumes persisted Santa compensating removal after recovery hit version_conflict. */
export async function resumeSantaCleanupAfterConflict(
  deps: ExclusiveSantaAddDeps,
  persisted: PersistedSantaCleanup,
  conflictError: NativeCartError
): Promise<void> {
  await deps.refresh();
  const latest = deps.getSnapshot();
  if (!latest || latest.version <= persisted.expectedVersion) {
    throw conflictError;
  }
  const unchanged = findUnchangedCartLine(
    latest,
    persisted.receipt,
    persisted.line
  );
  if (!unchanged) {
    return;
  }
  await runSantaCleanupLoop(deps, persisted.cartId, latest, unchanged, false);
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
    before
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
