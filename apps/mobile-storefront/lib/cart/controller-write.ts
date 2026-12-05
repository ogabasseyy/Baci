import type {
  CartItemIdentity,
  CartMergeResolution,
  CartSnapshot,
} from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import type { CartItem } from '@/stores/cart-store.types';
import type { SharedCartWrite } from '@/stores/shared-cart-writer';
import type { createCartCommandCoordinator } from './command-coordinator';
import { planNativeLegacyMerge } from './legacy-merge';
import { NativeCartError } from './shared-cart-client';
import { nativeWriteCommand } from './write-command';

export interface NativeCartWriteDeps {
  accept(next: CartSnapshot): Promise<void>;
  coordinator: ReturnType<typeof createCartCommandCoordinator>;
  ensureCart(): Promise<CartSnapshot>;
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
    item: Omit<CartItem, 'id'>,
    next: CartSnapshot
  ): Promise<void> {
    const matching = next.lines.filter(
      (line) => line.item.productId === item.product_id
    );
    const added = matching[0];
    const offeredMinor = exactSantaMinorUnits(
      item.negotiatedPrice ?? item.price
    );
    if (
      matching.length === 1 &&
      added?.quantity === 1 &&
      offeredMinor !== null &&
      added.lineTotalMinor === offeredMinor &&
      (item.negotiatedPrice === undefined ||
        (added.negotiationStatus === 'accepted' &&
          added.negotiatedUnitPriceMinor === offeredMinor))
    ) {
      await deps.accept(next);
      return;
    }

    if (matching.length === 1 && added) {
      // This product was absent at the add's expected version. Remove only
      // the resulting line and only while that result is still current.
      let restored: CartSnapshot;
      try {
        restored = await deps.coordinator.command(next.cartId, {
          operationId: deps.newOperationId(),
          expectedVersion: next.version,
          command: { type: 'remove', lineId: added.id },
        });
      } catch (error) {
        if (
          error instanceof NativeCartError &&
          error.code === 'version_conflict'
        ) {
          await deps.refresh();
        }
        throw error;
      }
      await deps.accept(restored);
    } else {
      await deps.accept(next);
    }
    throw new NativeCartError('invalid_item');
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
    const exclusiveItem =
      action.type === 'add' && action.exclusiveOffer ? action.item : undefined;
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
          if (!exclusiveItem) await deps.accept(next);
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
      if (exclusiveItem && next) await acceptExclusiveAdd(exclusiveItem, next);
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
