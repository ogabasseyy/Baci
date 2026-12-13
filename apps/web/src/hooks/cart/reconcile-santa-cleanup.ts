import { type CartSnapshot, findUnchangedCartLine } from '@baci/shared/cart';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import {
  clearPersistedWebSantaRecovery,
  persistSantaCleanupState,
} from './santa-recovery-storage';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { MAX_CONFLICT_ATTEMPTS } from './shared-cart-display';
import type { createCartProvisioning } from './shared-cart-provisioning';
import type { createCartSnapshotActions } from './shared-cart-snapshots';
import type {
  SharedCartPendingEntry,
  SharedCartSantaCleanup,
} from './shared-cart-state';
import type { SharedCartRuntime } from './use-shared-cart-runtime';

export type ReconcileContext = Pick<
  SharedCartRuntime,
  'dispatch' | 'generationRef' | 'merchantSlug' | 'stateRef'
> &
  Pick<ReturnType<typeof createCartProvisioning>, 'finishImportOp'> &
  Pick<ReturnType<typeof createCartSnapshotActions>, 'hydrateMissing'>;

export function sameCart(left: CartSnapshot, right: CartSnapshot) {
  return left.cartId === right.cartId && left.merchantId === right.merchantId;
}

export function santaOfferOf(entry: SharedCartPendingEntry) {
  return entry.intent.kind === 'add'
    ? entry.intent.options?.santaOffer
    : undefined;
}

export function rejectSantaAdd(
  context: ReconcileContext,
  generation: number,
  entry: SharedCartPendingEntry,
  before: CartSnapshot,
  current: CartSnapshot | null,
  retryCleanup?: SharedCartSantaCleanup
) {
  const { dispatch, hydrateMissing } = context;
  const confirmed = context.stateRef.current.confirmed;
  if (
    current &&
    sameCart(current, before) &&
    current.version >= before.version &&
    (!confirmed ||
      (sameCart(current, confirmed) && current.version >= confirmed.version))
  ) {
    dispatch({ generation, snapshot: current, type: 'snapshot/polled' });
    void hydrateMissing(current);
  }
  dispatch({
    code: retryCleanup ? 'temporarily_unavailable' : 'invalid_item',
    generation,
    operationId: entry.operationId,
    retryable: Boolean(retryCleanup),
    santaCleanup: retryCleanup,
    type: 'command/failed',
  });
  if (!retryCleanup) {
    clearPersistedWebSantaRecovery(context.merchantSlug, entry.operationId);
    santaOfferOf(entry)?.onSettled?.('rejected');
  }
}

function ownsCleanupLine(
  snapshot: CartSnapshot,
  cleanup: SharedCartSantaCleanup
) {
  return (
    snapshot.version === cleanup.receipt.version &&
    Boolean(findUnchangedCartLine(snapshot, cleanup.receipt, cleanup.line))
  );
}

function isCurrentCartVersion(
  snapshot: CartSnapshot | null,
  receipt: CartSnapshot
): snapshot is CartSnapshot {
  return Boolean(
    snapshot &&
      sameCart(snapshot, receipt) &&
      snapshot.version >= receipt.version
  );
}

/** Keep the original remove envelope across retries. */
export async function cleanUpSantaAdd(
  context: ReconcileContext,
  generation: number,
  entry: SharedCartPendingEntry,
  cleanup: SharedCartSantaCleanup,
  refenceCount = 0
): Promise<void> {
  const { receipt, line, cookieEpoch } = cleanup;
  const { merchantSlug } = context;
  const isStale = (snapshot: CartSnapshot) =>
    sameCart(snapshot, receipt) && snapshot.version < receipt.version;
  const isCurrent = () =>
    context.generationRef.current === generation &&
    isCartCookieEpochCurrent(cookieEpoch, merchantSlug);
  const superseded = () => {
    const latest = context.stateRef.current.confirmed;
    return (
      latest &&
      (!sameCart(latest, receipt) ||
        latest.state !== 'active' ||
        latest.version > receipt.version ||
        (latest.version === receipt.version &&
          !ownsCleanupLine(latest, cleanup)))
    );
  };
  const buildRefencedCleanup = (
    snapshot: CartSnapshot | null
  ): SharedCartSantaCleanup | null => {
    const latest = context.stateRef.current.confirmed;
    if (
      !snapshot ||
      !sameCart(snapshot, receipt) ||
      snapshot.state !== 'active' ||
      snapshot.version <= receipt.version ||
      (latest &&
        (!sameCart(snapshot, latest) || snapshot.version < latest.version))
    )
      return null;
    const unchanged = findUnchangedCartLine(snapshot, receipt, line);
    if (!unchanged) return null;
    return {
      ...cleanup,
      line: unchanged,
      operationId: crypto.randomUUID(),
      receipt: snapshot,
    };
  };
  const refenceCleanup = (
    snapshot: CartSnapshot | null
  ): Promise<void> | null => {
    const nextCleanup = buildRefencedCleanup(snapshot);
    if (!nextCleanup) return null;
    persistSantaCleanupState(merchantSlug, nextCleanup, cleanup.operationId);
    if (refenceCount >= MAX_CONFLICT_ATTEMPTS) {
      rejectSantaAdd(
        context,
        generation,
        entry,
        nextCleanup.receipt,
        nextCleanup.receipt,
        nextCleanup
      );
      return Promise.resolve();
    }
    return cleanUpSantaAdd(
      context,
      generation,
      entry,
      nextCleanup,
      refenceCount + 1
    );
  };
  const finish = (current: CartSnapshot | null, retryable = false) => {
    const retained = retryable && !superseded();
    if (!retained)
      clearPersistedWebSantaRecovery(merchantSlug, cleanup.operationId);
    rejectSantaAdd(
      context,
      generation,
      entry,
      receipt,
      current,
      retained ? cleanup : undefined
    );
  };

  if (!isCurrent()) return;
  if (!ownsCleanupLine(receipt, cleanup)) return finish(null);
  const isResumed = entry.santaCleanup?.operationId === cleanup.operationId;
  if (isResumed) {
    context.dispatch({
      generation,
      operationId: entry.operationId,
      type: 'command/sending',
    });
  }
  if (superseded())
    return refenceCleanup(context.stateRef.current.confirmed) ?? finish(null);
  if (isResumed) {
    const live = await fetchSharedCartSnapshot(undefined, merchantSlug);
    if (!isCurrent()) return;
    if (live.ok && isStale(live.snapshot)) return finish(null, true);
    const refenced = live.ok ? refenceCleanup(live.snapshot) : null;
    if (refenced) return refenced;
    if (!live.ok || !ownsCleanupLine(live.snapshot, cleanup) || superseded())
      return finish(live.ok ? live.snapshot : null, !live.ok && live.retryable);
  }
  const removed = await sendSharedCartCommand(
    {
      operationId: cleanup.operationId,
      expectedVersion: receipt.version,
      command: { type: 'remove', lineId: line.id },
    },
    merchantSlug
  );
  if (!isCurrent()) return;
  let current = removed.snapshot;
  let retryRead = false;
  if (!isCurrentCartVersion(current, receipt)) {
    const read = await fetchSharedCartSnapshot(undefined, merchantSlug);
    if (!isCurrent()) return;
    current =
      read.ok && isCurrentCartVersion(read.snapshot, receipt)
        ? read.snapshot
        : null;
    retryRead = read.ok ? isStale(read.snapshot) : read.retryable;
  }
  if (!removed.ok && removed.code === 'version_conflict')
    return (
      refenceCleanup(current) ??
      refenceCleanup(context.stateRef.current.confirmed) ??
      finish(
        current,
        retryRead || Boolean(current && ownsCleanupLine(current, cleanup))
      )
    );
  if (!removed.ok && removed.retryable) {
    const refenced =
      buildRefencedCleanup(current) ??
      buildRefencedCleanup(context.stateRef.current.confirmed);
    if (refenced) {
      persistSantaCleanupState(merchantSlug, refenced, cleanup.operationId);
      rejectSantaAdd(
        context,
        generation,
        entry,
        receipt,
        refenced.receipt,
        refenced
      );
      return;
    }
  }
  finish(
    current,
    !removed.ok &&
      removed.retryable &&
      (current ? ownsCleanupLine(current, cleanup) : retryRead)
  );
}

export function resumeSantaCartCleanup(
  context: ReconcileContext,
  generation: number,
  entry: SharedCartPendingEntry
) {
  return entry.santaCleanup
    ? cleanUpSantaAdd(context, generation, entry, entry.santaCleanup)
    : null;
}
