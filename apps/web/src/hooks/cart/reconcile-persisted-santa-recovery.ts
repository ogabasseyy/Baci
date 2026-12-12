import { type CartSnapshot, findUnchangedCartLine } from '@baci/shared/cart';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { sameCart } from './reconcile-santa-cleanup';
import { confirmedSantaPrice } from './santa-offer-add';
import { resolveSentSantaRecovery } from './santa-recovery-ownership';
import {
  clearAllPersistedWebSantaRecoveries,
  clearPersistedWebSantaRecovery,
  loadPersistedWebSantaRecoveries,
  type PersistedWebSantaCleanup,
  prunePinnedSantaLines,
  savePersistedWebSantaCleanup,
  settlePersistedWebSantaOffer,
} from './santa-recovery-storage';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { MAX_CONFLICT_ATTEMPTS } from './shared-cart-display';
import { isTerminalCart } from './shared-cart-queue';

async function runPersistedCleanup(
  merchantSlug: string | null,
  initial: PersistedWebSantaCleanup,
  isCurrent: () => boolean,
  cookieEpoch: string | null | undefined,
  latest: CartSnapshot
): Promise<CartSnapshot> {
  let cleanup = initial;
  let current = latest;
  for (let refenceCount = 0; ; refenceCount += 1) {
    if (!isCurrent() || !isCartCookieEpochCurrent(cookieEpoch, merchantSlug)) {
      return current;
    }
    const unchanged = findUnchangedCartLine(
      current,
      cleanup.receipt,
      cleanup.line
    );
    if (!unchanged) {
      clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
      return current;
    }
    if (current.version > cleanup.receipt.version) {
      if (refenceCount >= MAX_CONFLICT_ATTEMPTS) return current;
      const nextCleanup: PersistedWebSantaCleanup = {
        ...cleanup,
        line: unchanged,
        operationId: crypto.randomUUID(),
        receipt: current,
      };
      savePersistedWebSantaCleanup(
        merchantSlug,
        nextCleanup,
        cleanup.operationId
      );
      cleanup = nextCleanup;
    }
    const removed = await sendSharedCartCommand(
      {
        operationId: cleanup.operationId,
        expectedVersion: cleanup.receipt.version,
        command: { type: 'remove', lineId: cleanup.line.id },
      },
      merchantSlug
    );
    if (!isCurrent()) return current;
    let nextSnapshot = removed.snapshot;
    if (!nextSnapshot || nextSnapshot.version <= cleanup.receipt.version) {
      const read = await fetchSharedCartSnapshot(undefined, merchantSlug);
      if (!isCurrent()) return current;
      nextSnapshot =
        read.ok && read.snapshot.version >= current.version
          ? read.snapshot
          : null;
    }
    if (nextSnapshot && sameCart(nextSnapshot, current)) {
      current = nextSnapshot;
    }
    if (removed.ok) {
      clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
      return current;
    }
    if (removed.code === 'version_conflict') {
      // A failed or stale refresh cannot prove the rejected line is gone.
      if (!nextSnapshot || nextSnapshot.version <= cleanup.receipt.version)
        return current;
      if (!sameCart(nextSnapshot, cleanup.receipt)) {
        clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
        return current;
      }
      const nextUnchanged = findUnchangedCartLine(
        nextSnapshot,
        cleanup.receipt,
        cleanup.line
      );
      if (!nextUnchanged) {
        clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
        return current;
      }
      const nextCleanup: PersistedWebSantaCleanup = {
        ...cleanup,
        line: nextUnchanged,
        operationId: crypto.randomUUID(),
        receipt: nextSnapshot,
      };
      savePersistedWebSantaCleanup(
        merchantSlug,
        nextCleanup,
        cleanup.operationId
      );
      cleanup = nextCleanup;
      if (refenceCount >= MAX_CONFLICT_ATTEMPTS) return current;
      continue;
    }
    if (removed.retryable) {
      if (
        nextSnapshot &&
        sameCart(nextSnapshot, cleanup.receipt) &&
        nextSnapshot.version > cleanup.receipt.version
      ) {
        const nextUnchanged = findUnchangedCartLine(
          nextSnapshot,
          cleanup.receipt,
          cleanup.line
        );
        if (!nextUnchanged) {
          clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
          return current;
        }
        savePersistedWebSantaCleanup(
          merchantSlug,
          {
            ...cleanup,
            line: nextUnchanged,
            operationId: crypto.randomUUID(),
            receipt: nextSnapshot,
          },
          cleanup.operationId
        );
      }
      return current;
    }
    clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
    return current;
  }
}

/** Resumes persisted Santa verification/cleanup after reload or refresh. */
export async function reconcilePersistedWebSantaRecoveries(
  merchantSlug: string | null,
  snapshot: CartSnapshot,
  isCurrent: () => boolean,
  cookieEpoch: string | null | undefined
): Promise<CartSnapshot> {
  prunePinnedSantaLines(merchantSlug, snapshot);
  if (isTerminalCart(snapshot)) {
    clearAllPersistedWebSantaRecoveries(merchantSlug);
    return snapshot;
  }
  const records = loadPersistedWebSantaRecoveries(merchantSlug);
  if (records.length === 0) return snapshot;

  let current = snapshot;
  for (const record of records) {
    if (!isCurrent() || !isCartCookieEpochCurrent(cookieEpoch, merchantSlug)) {
      return current;
    }
    if (
      record.cartId !== current.cartId ||
      record.merchantId !== current.merchantId
    ) {
      clearPersistedWebSantaRecovery(merchantSlug, record.operationId);
      continue;
    }
    if (record.kind === 'sent') {
      const added = resolveSentSantaRecovery(current, record);
      if (added === 'wait') continue;
      if (!added) {
        clearPersistedWebSantaRecovery(merchantSlug, record.operationId);
        continue;
      }
      if (confirmedSantaPrice(current, added, record.offer)) {
        settlePersistedWebSantaOffer(
          merchantSlug,
          record.operationId,
          current.cartId,
          added.id
        );
        continue;
      }
      const cleanup: PersistedWebSantaCleanup = {
        kind: 'cleanup',
        merchantId: current.merchantId,
        cartId: current.cartId,
        cookieEpoch,
        operationId: crypto.randomUUID(),
        receipt: current,
        line: added,
      };
      savePersistedWebSantaCleanup(merchantSlug, cleanup, record.operationId);
      current = await runPersistedCleanup(
        merchantSlug,
        cleanup,
        isCurrent,
        cookieEpoch,
        current
      );
      continue;
    }
    if (current.version < record.receipt.version) continue;
    current = await runPersistedCleanup(
      merchantSlug,
      record,
      isCurrent,
      cookieEpoch,
      current
    );
  }
  prunePinnedSantaLines(merchantSlug, current);
  return current;
}
