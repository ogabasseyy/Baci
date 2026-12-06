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
  buildExclusiveOfferRecoveryMeta,
  createExclusiveAddTracker,
  extractPersistedExclusiveAdd,
  extractPersistedSantaCleanup,
  isTransientCleanupError,
  MAX_TRANSIENT_CLEANUP_RETRIES,
  resumeSantaCleanupAfterConflict,
} from './exclusive-santa-add';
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
  refresh(): Promise<void>;
  status(status: 'pending' | 'ready'): void;
}

/** Command-issuing controller operations: shopper writes and legacy choice. */
export function createNativeCartWrite(deps: NativeCartWriteDeps) {
  const exclusiveAddTracker = createExclusiveAddTracker();

  async function acceptRecovered(
    pendingOrOperationId:
      | string
      | Pick<PendingCartRequest, 'operationId' | 'body'>,
    recovered: CartSnapshot,
    fallbackAccept: (next: CartSnapshot) => Promise<void>
  ): Promise<void> {
    const operationId =
      typeof pendingOrOperationId === 'string'
        ? pendingOrOperationId
        : pendingOrOperationId.operationId;
    const tracked = exclusiveAddTracker.consume(operationId);
    if (tracked) {
      await acceptExclusiveSantaAdd(
        deps,
        tracked.offer,
        tracked.before,
        recovered
      );
      return;
    }
    if (typeof pendingOrOperationId !== 'string') {
      const persisted = extractPersistedExclusiveAdd(
        pendingOrOperationId.body,
        deps.merchantId ?? recovered.merchantId
      );
      if (persisted) {
        await acceptExclusiveSantaReceipt(
          deps,
          persisted.meta,
          persisted.before,
          recovered
        );
        return;
      }
    }
    await fallbackAccept(recovered);
  }

  async function recoverPending(
    pending: Pick<PendingCartRequest, 'operationId' | 'body'>,
    fallbackAccept: (next: CartSnapshot) => Promise<void>
  ): Promise<boolean> {
    let recovered: CartSnapshot | null;
    try {
      recovered = await deps.coordinator.recover();
    } catch (error) {
      if (
        error instanceof NativeCartError &&
        !error.indeterminate &&
        error.code === 'version_conflict'
      ) {
        const persistedCleanup = extractPersistedSantaCleanup(pending.body);
        if (persistedCleanup) {
          await resumeSantaCleanupAfterConflict(deps, persistedCleanup, error);
          return true;
        }
      }
      throw error;
    }
    if (!recovered) return false;
    await acceptRecovered(pending, recovered, fallbackAccept);
    return true;
  }

  async function write(action: SharedCartWrite): Promise<void> {
    if (action.type === 'legacy_restore' || action.type === 'legacy_generation')
      return;
    if (action.type === 'legacy_reprice') {
      await deps.refresh();
      return;
    }
    let current = await deps.ensureCart();
    deps.status('pending');
    const command = nativeWriteCommand(action, current);
    if (!command) {
      deps.status('ready');
      return;
    }
    if (action.type === 'clear') {
      for (let attempt = 0; ; attempt += 1) {
        try {
          await deps.accept(
            await deps.coordinator.command(current.cartId, {
              operationId: deps.newOperationId(),
              expectedVersion: current.version,
              command,
            })
          );
          return;
        } catch (error) {
          // A bound order already completed this cart server-side, so
          // clearing it is rejected as locked. Retire the finished
          // generation locally instead of failing the checkout that
          // just succeeded; the next write starts a fresh session. The
          // lock alone does not prove that outcome — carts in checkout
          // are locked too — so only swallow it once the refreshed cart
          // is actually terminal.
          if (
            error instanceof NativeCartError &&
            error.code === 'cart_locked'
          ) {
            await deps.refresh();
            if (deps.getTerminal()) return;
            throw error;
          }
          // Clear is idempotent against the current version, so a
          // concurrent update is safely retried once after refresh,
          // like every other native write.
          if (
            attempt > 0 ||
            !(error instanceof NativeCartError) ||
            error.code !== 'version_conflict'
          )
            throw error;
          await deps.refresh();
          current = await deps.ensureCart();
        }
      }
    }
    const exclusiveAdd =
      action.type === 'add' && action.exclusiveOffer
        ? { item: action.item, currency: action.exclusiveOffer.currency }
        : undefined;
    let conflictAttempt = 0;
    let transientAttempt = 0;
    let recoveringPending = false;
    let activeOpId: string | null = null;
    for (;;) {
      let next: CartSnapshot | null | undefined;
      try {
        const nextCommand = recoveringPending
          ? null
          : nativeWriteCommand(action, current);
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
        if (activeOpId) {
          exclusiveAddTracker.clear(activeOpId);
          activeOpId = null;
        }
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
      if (activeOpId) {
        exclusiveAddTracker.clear(activeOpId);
        activeOpId = null;
      }
      // Cleanup has its own version fence. A cleanup failure must never
      // retry the original add.
      if (exclusiveAdd) {
        if (next) {
          await acceptExclusiveSantaAdd(deps, exclusiveAdd, current, next);
        } else if (recoveringPending) {
          await deps.refresh();
          throw new NativeCartError('invalid_item');
        }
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
    const lines = plan.lines;
    const result = await deps.coordinator.command(incoming.cartId, {
      operationId: deps.newOperationId(),
      expectedVersion: incoming.version,
      command: { type: 'replace', lines },
    });
    deps.setIncoming(null);
    await deps.accept(result);
    deps.onMergeConflicts?.([], undefined);
  }

  return { acceptRecovered, chooseLegacy, recoverPending, write };
}
