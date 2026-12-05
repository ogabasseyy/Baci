import {
  type CartItemIdentity,
  type CartMergeResolution,
  type CartSnapshot,
  findUnchangedCartLine,
} from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import type { CartItem } from '@/stores/cart-store.types';
import type { SharedCartWrite } from '@/stores/shared-cart-writer';
import type { createCartCommandCoordinator } from './command-coordinator';
import { planNativeLegacyMerge } from './legacy-merge';
import { NativeCartError } from './shared-cart-client';
import { nativeWriteCommand } from './write-command';

const MAX_TRANSIENT_CLEANUP_RETRIES = 2;

function isTransientCleanupError(error: unknown): boolean {
  return (
    error instanceof NativeCartError &&
    (error.indeterminate ||
      error.code === 'temporarily_unavailable' ||
      error.code === 'rate_limited')
  );
}

export interface NativeCartWriteDeps {
  accept(next: CartSnapshot): Promise<void>;
  coordinator: ReturnType<typeof createCartCommandCoordinator>;
  ensureCart(): Promise<CartSnapshot>;
  getSnapshot(): CartSnapshot | null;
  getTerminal(): boolean;
  getIncoming(): CartSnapshot | null;
  setIncoming(next: CartSnapshot | null): void;
  getLegacy(): { items: CartItem[] };
  newOperationId(): string;
  onMergeConflicts?(items: CartItemIdentity[], reason?: string): void;
  refresh(): Promise<void>;
  status(status: 'pending' | 'ready'): void;
}

/** Command-issuing controller operations: shopper writes and legacy choice. */
export function createNativeCartWrite(deps: NativeCartWriteDeps) {
  async function acceptExclusiveAdd(
    offer: { item: Omit<CartItem, 'id'>; currency: string },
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
        (line) =>
          line.id === added.id || line.item.productId === item.product_id
      ) ||
      next.lines.some((line) => line !== added && line.id === added.id)
    ) {
      await deps.refresh();
      throw new NativeCartError('invalid_item');
    }

    const offeredMinor = exactSantaMinorUnits(
      item.negotiatedPrice ?? item.price
    );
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
    for (let attempt = 0; ; attempt += 1) {
      let next: CartSnapshot | undefined;
      try {
        const nextCommand = nativeWriteCommand(action, current);
        if (nextCommand) {
          next = await deps.coordinator.command(current.cartId, {
            operationId: deps.newOperationId(),
            expectedVersion: current.version,
            command: nextCommand,
          });
          if (!exclusiveAdd) await deps.accept(next);
        }
      } catch (error) {
        if (
          attempt > 0 ||
          !(error instanceof NativeCartError) ||
          error.code !== 'version_conflict'
        )
          throw error;
        await deps.refresh();
        current = await deps.ensureCart();
        continue;
      }
      // Cleanup has its own version fence. A cleanup failure must never
      // retry the original add.
      if (exclusiveAdd && next)
        await acceptExclusiveAdd(exclusiveAdd, current, next);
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

  return { chooseLegacy, write };
}
