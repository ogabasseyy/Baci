import {
  type CartLine,
  type CartSnapshot,
  findUnchangedCartLine,
} from '@baci/shared/cart';
import type { createCartCommandCoordinator } from './command-coordinator';
import {
  buildSantaCleanupRecoveryMeta,
  type PersistedSantaCleanup,
} from './exclusive-santa-recovery';
import { NativeCartError } from './shared-cart-client';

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

export async function readLatestSnapshot(
  deps: ExclusiveSantaAddDeps
): Promise<CartSnapshot | null> {
  if (deps.readLatest) return deps.readLatest();
  await deps.refresh();
  return deps.getSnapshot();
}

export async function runSantaCleanupLoop(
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
  let activePendingOpId = replaceOperationId;
  for (;;) {
    let restored: CartSnapshot | null;
    let attemptOpId = activePendingOpId;
    try {
      if (recoveringPending) {
        restored = await deps.coordinator.recover();
      } else {
        const nextOpId = deps.newOperationId();
        attemptOpId = nextOpId;
        const cleanupMeta = buildSantaCleanupRecoveryMeta(
          currentReceipt,
          currentLine
        );
        const payload = {
          operationId: nextOpId,
          expectedVersion,
          command: { type: 'remove' as const, lineId: currentLine.id },
        };
        const replaceOpId = activePendingOpId;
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
        if (!recoveringPending && attemptOpId) activePendingOpId = attemptOpId;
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
      if (!recoveringPending && attemptOpId) activePendingOpId = attemptOpId;
      recoveringPending = false;
      const latest = await readLatestSnapshot(deps);
      const hasAdvancingVersion = Boolean(
        latest && latest.version > expectedVersion
      );
      const unchanged =
        latest && latest.version > expectedVersion
          ? findUnchangedCartLine(latest, currentReceipt, currentLine)
          : undefined;
      if (!latest || latest.version <= expectedVersion || !unchanged) {
        if (hasAdvancingVersion && activePendingOpId) {
          await deps.coordinator.clearPending?.(activePendingOpId);
        }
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
          {
            santaCleanup: stagedMeta,
            ...(activePendingOpId
              ? { replaceOperationId: activePendingOpId }
              : {}),
          }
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

/** Resumes persisted Santa compensating removal after recovery hit version_conflict. */
export async function resumeSantaCleanupAfterConflict(
  deps: ExclusiveSantaAddDeps,
  operationId: string,
  persisted: PersistedSantaCleanup,
  conflictError: NativeCartError
): Promise<void> {
  const latest = await readLatestSnapshot(deps);
  if (!latest || latest.version <= persisted.expectedVersion) {
    throw conflictError;
  }
  const unchanged = findUnchangedCartLine(
    latest,
    persisted.receipt,
    persisted.line
  );
  if (!unchanged) {
    await deps.coordinator.clearPending?.(operationId);
    return;
  }
  await runSantaCleanupLoop(
    deps,
    persisted.cartId,
    latest,
    unchanged,
    false,
    operationId
  );
}
