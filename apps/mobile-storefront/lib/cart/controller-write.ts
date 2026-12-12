import type {
  CartItemIdentity,
  CartMergeResolution,
  CartSnapshot,
} from '@baci/shared/cart';
import type { CartItem } from '@/stores/cart-store.types';
import type { SharedCartWrite } from '@/stores/shared-cart-writer';
import type { createCartCommandCoordinator } from './command-coordinator';
import {
  acceptExclusiveSantaAdd,
  acceptExclusiveSantaReceipt,
  isTransientCleanupError,
  MAX_TRANSIENT_CLEANUP_RETRIES,
  reconcileExpiredExclusiveAdd,
  resumeSantaCleanupAfterConflict,
} from './exclusive-santa-add';
import {
  buildExclusiveOfferRecoveryMeta,
  createExclusiveAddTracker,
  extractPersistedExclusiveAdd,
  extractPersistedSantaCleanup,
  isExclusiveOfferExpired,
} from './exclusive-santa-recovery';
import { planNativeLegacyMerge } from './legacy-merge';
import type { PendingCartRequest } from './pending-request';
import { NativeCartError } from './shared-cart-client';
import { nativeWriteCommand } from './write-command';

export interface NativeCartWriteDeps {
  accept(next: CartSnapshot): Promise<void>;
  coordinator: ReturnType<typeof createCartCommandCoordinator>;
  ensureCart(): Promise<CartSnapshot>;
  getSnapshot(): CartSnapshot | null;
  getTerminal(): boolean;
  getIncoming(): CartSnapshot | null;
  setIncoming(next: CartSnapshot | null): void;
  getLegacy(): { items: CartItem[] };
  merchantId?: string;
  newOperationId(): string;
  onMergeConflicts?(items: CartItemIdentity[], reason?: string): void;
  pinSantaLine?(lineId: string): void;
  pinnedSantaLineIds?: ReadonlySet<string>;
  readLatest?(): Promise<CartSnapshot>;
  refresh(): Promise<void>;
  status(status: 'pending' | 'ready'): void;
}

/** Command-issuing controller operations: shopper writes and legacy choice. */
export function createNativeCartWrite(deps: NativeCartWriteDeps) {
  const exclusiveAddTracker = createExclusiveAddTracker();

  async function acceptRecovered(
    target: string | Pick<PendingCartRequest, 'operationId' | 'body'>,
    recovered: CartSnapshot,
    fallbackAccept: (next: CartSnapshot) => Promise<void>
  ): Promise<void> {
    const operationId =
      typeof target === 'string' ? target : target.operationId;
    const tracked = exclusiveAddTracker.consume(operationId);
    if (tracked) {
      await acceptExclusiveSantaAdd(
        deps,
        tracked.offer,
        tracked.before,
        recovered,
        operationId
      );
      return;
    }
    const persisted =
      typeof target !== 'string'
        ? extractPersistedExclusiveAdd(
            target.body,
            deps.merchantId ?? recovered.merchantId
          )
        : null;
    if (persisted) {
      await acceptExclusiveSantaReceipt(
        deps,
        persisted.meta,
        persisted.before,
        recovered,
        operationId
      );
      return;
    }
    await fallbackAccept(recovered);
  }

  async function recoverPending(
    pending: Pick<PendingCartRequest, 'operationId' | 'body'>,
    fallbackAccept: (next: CartSnapshot) => Promise<void>
  ): Promise<boolean> {
    try {
      const recovered = await deps.coordinator.recover();
      if (!recovered) return false;
      await acceptRecovered(pending, recovered, fallbackAccept);
      return true;
    } catch (error) {
      if (!(error instanceof NativeCartError) || error.indeterminate)
        throw error;
      const cleanup =
        error.code === 'version_conflict'
          ? extractPersistedSantaCleanup(pending.body)
          : null;
      if (cleanup) {
        const resume = resumeSantaCleanupAfterConflict;
        await resume(deps, pending.operationId, cleanup, error);
        return true;
      }
      if (error.code === 'version_conflict') throw error;
      const add =
        error.code === 'invalid_item'
          ? extractPersistedExclusiveAdd(pending.body, deps.merchantId ?? '')
          : null;
      if (add && isExclusiveOfferExpired(add.meta.expiresAt)) {
        exclusiveAddTracker.clear(pending.operationId);
        return !(await reconcileExpiredExclusiveAdd(
          deps,
          pending.operationId,
          add.meta,
          add.before
        ));
      }
      throw error;
    }
  }

  async function writeClear(current: CartSnapshot): Promise<void> {
    let active = current;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await deps.accept(
          await deps.coordinator.command(active.cartId, {
            operationId: deps.newOperationId(),
            expectedVersion: active.version,
            command: { type: 'clear' },
          })
        );
        return;
      } catch (error) {
        if (error instanceof NativeCartError && error.code === 'cart_locked') {
          await deps.refresh();
          if (deps.getTerminal()) return;
          throw error;
        }
        if (
          attempt > 0 ||
          !(error instanceof NativeCartError) ||
          error.code !== 'version_conflict'
        )
          throw error;
        await deps.refresh();
        active = await deps.ensureCart();
      }
    }
  }

  async function write(action: SharedCartWrite): Promise<void> {
    if (action.type === 'legacy_restore' || action.type === 'legacy_generation')
      return;
    if (action.type === 'legacy_reprice') return deps.refresh();
    let current = await deps.ensureCart();
    deps.status('pending');
    const command = nativeWriteCommand(
      action,
      current,
      deps.pinnedSantaLineIds
    );
    if (!command) return deps.status('ready');
    if (action.type === 'clear') return writeClear(current);
    const exclusiveAdd =
      action.type === 'add' && action.exclusiveOffer
        ? { item: action.item, ...action.exclusiveOffer }
        : undefined;
    let conflictAttempt = 0;
    let transientAttempt = 0;
    let recoveringPending = false;
    let activeOpId: string | null = null;
    const clearTracked = () => {
      const opId = activeOpId;
      if (activeOpId) {
        exclusiveAddTracker.clear(activeOpId);
        activeOpId = null;
      }
      return opId ?? undefined;
    };
    for (;;) {
      let next: CartSnapshot | null | undefined;
      try {
        const nextCommand = recoveringPending
          ? null
          : nativeWriteCommand(action, current, deps.pinnedSantaLineIds);
        if (recoveringPending) {
          next = await deps.coordinator.recover();
        } else if (nextCommand) {
          const operationId = deps.newOperationId();
          if (exclusiveAdd) {
            activeOpId = operationId;
            exclusiveAddTracker.track(operationId, exclusiveAdd, current);
          }
          const recoveryMeta = exclusiveAdd
            ? buildExclusiveOfferRecoveryMeta(exclusiveAdd, current)
            : null;
          const payload = {
            operationId,
            expectedVersion: current.version,
            command: nextCommand,
          };
          next = recoveryMeta
            ? await deps.coordinator.command(current.cartId, payload, {
                exclusiveOffer: recoveryMeta,
              })
            : await deps.coordinator.command(current.cartId, payload);
          if (!exclusiveAdd) await deps.accept(next);
        }
      } catch (error) {
        if (exclusiveAdd && isTransientCleanupError(error)) {
          if (
            transientAttempt < MAX_TRANSIENT_CLEANUP_RETRIES &&
            typeof deps.coordinator.recover === 'function'
          ) {
            transientAttempt += 1;
            recoveringPending = true;
            continue;
          }
          throw error;
        }
        clearTracked();
        if (
          conflictAttempt > 0 ||
          !(error instanceof NativeCartError) ||
          error.indeterminate ||
          error.code !== 'version_conflict'
        )
          throw error;
        recoveringPending = false;
        conflictAttempt += 1;
        await deps.refresh();
        current = await deps.ensureCart();
        continue;
      }
      const clear = clearTracked;
      const settledOpId = clear();
      // Cleanup uses its own version fence; never retry the add.
      if (exclusiveAdd && next) {
        await acceptExclusiveSantaAdd(
          deps,
          exclusiveAdd,
          current,
          next,
          settledOpId
        );
      } else if (exclusiveAdd && recoveringPending) {
        if (settledOpId) await deps.coordinator.clearPending?.(settledOpId);
        await deps.refresh();
        throw new NativeCartError('invalid_item');
      }
      return;
    }
  }

  async function chooseLegacy(
    choice: 'keep_server' | 'merge',
    resolutions: CartMergeResolution[] = []
  ): Promise<void> {
    const incoming = deps.getIncoming();
    if (!incoming) throw new NativeCartError('refresh_required');
    if (choice === 'keep_server') {
      deps.setIncoming(null);
      await deps.accept(incoming);
      deps.onMergeConflicts?.([], undefined);
      return;
    }
    const plan = planNativeLegacyMerge(
      incoming,
      deps.getLegacy().items,
      resolutions
    );
    if (!plan.ok) {
      if (plan.code === 'merge_conflict')
        deps.onMergeConflicts?.(
          plan.conflicts.map((conflict) => conflict.item),
          plan.reason
        );
      throw new NativeCartError(plan.code);
    }
    const result = await deps.coordinator.command(incoming.cartId, {
      operationId: deps.newOperationId(),
      expectedVersion: incoming.version,
      command: { type: 'replace', lines: plan.lines },
    });
    deps.setIncoming(null);
    await deps.accept(result);
    deps.onMergeConflicts?.([], undefined);
  }

  return { acceptRecovered, chooseLegacy, recoverPending, write };
}
