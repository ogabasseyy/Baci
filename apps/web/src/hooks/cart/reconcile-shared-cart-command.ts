import {
  type CartLine,
  type CartSnapshot,
  findUnchangedCartLine,
} from '@baci/shared/cart';
import { santaMinorUnits } from '@/lib/chatwoot/santa-price-terms';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import type { AddToCartOptions } from './cart-types';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import type { createCartProvisioning } from './shared-cart-provisioning';
import type { createCartSnapshotActions } from './shared-cart-snapshots';
import type {
  SharedCartPendingEntry,
  SharedCartSantaCleanup,
} from './shared-cart-state';
import type { SharedCartRuntime } from './use-shared-cart-runtime';

type SantaOffer = NonNullable<AddToCartOptions['santaOffer']>;

type ReconcileContext = Pick<
  SharedCartRuntime,
  'dispatch' | 'generationRef' | 'merchantSlug' | 'stateRef'
> &
  Pick<ReturnType<typeof createCartProvisioning>, 'finishImportOp'> &
  Pick<ReturnType<typeof createCartSnapshotActions>, 'hydrateMissing'>;

function sameCart(left: CartSnapshot, right: CartSnapshot) {
  return left.cartId === right.cartId && left.merchantId === right.merchantId;
}

function santaOfferOf(entry: SharedCartPendingEntry) {
  return entry.intent.kind === 'add'
    ? entry.intent.options?.santaOffer
    : undefined;
}

async function readConfirmedCart(merchantSlug: string | null) {
  const fresh = await fetchSharedCartSnapshot(undefined, merchantSlug);
  return fresh.ok ? fresh.snapshot : null;
}

function confirmedSantaPrice(
  snapshot: CartSnapshot,
  line: CartLine | undefined,
  offer: SantaOffer
) {
  const offeredMinor = santaMinorUnits(offer.grantedPrice);
  const isFullPrice = offer.grantedPrice === offer.catalogPrice;
  const withoutNegotiation =
    line?.negotiationStatus === undefined &&
    line?.negotiatedUnitPriceMinor === undefined;
  const catalogMinor =
    line?.catalogUnitPriceMinor ??
    (isFullPrice && withoutNegotiation ? line?.unitPriceMinor : undefined);
  return (
    snapshot.currency === offer.currency &&
    catalogMinor === santaMinorUnits(offer.catalogPrice) &&
    line?.quantity === 1 &&
    line.voucherToken === undefined &&
    line.voucherAwardId === undefined &&
    line.unitPriceMinor === offeredMinor &&
    line.lineTotalMinor === offeredMinor &&
    (isFullPrice
      ? withoutNegotiation
      : line.negotiationStatus === 'accepted' &&
        line.negotiatedUnitPriceMinor === offeredMinor)
  );
}

function rejectSantaAdd(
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
  if (!retryCleanup) santaOfferOf(entry)?.onSettled?.('rejected');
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
async function cleanUpSantaAdd(
  context: ReconcileContext,
  generation: number,
  entry: SharedCartPendingEntry,
  cleanup: SharedCartSantaCleanup
): Promise<void> {
  const { receipt, line, cookieEpoch } = cleanup;
  const { merchantSlug } = context;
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
  const refenceCleanup = (snapshot: CartSnapshot | null) => {
    const latest = context.stateRef.current.confirmed;
    if (
      cleanup.refenced ||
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
    return cleanUpSantaAdd(context, generation, entry, {
      ...cleanup,
      line: unchanged,
      operationId: crypto.randomUUID(),
      receipt: snapshot,
      refenced: true,
    });
  };
  const finish = (current: CartSnapshot | null, retryable = false) =>
    rejectSantaAdd(
      context,
      generation,
      entry,
      receipt,
      current,
      retryable && !superseded() ? cleanup : undefined
    );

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
    retryRead = !read.ok && read.retryable;
  }
  if (!removed.ok && removed.code === 'version_conflict')
    return refenceCleanup(current) ?? finish(current);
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

/** The queue waits for this result before sending any later shopper edit. */
export async function reconcileSharedCartCommand(
  context: ReconcileContext,
  generation: number,
  cookieEpoch: string | null | undefined,
  entry: SharedCartPendingEntry,
  before: CartSnapshot,
  snapshot: CartSnapshot
) {
  const offer = santaOfferOf(entry);
  const { dispatch, finishImportOp, hydrateMissing, merchantSlug } = context;
  const operationId = entry.operationId;
  const isCurrent = () =>
    context.generationRef.current === generation &&
    isCartCookieEpochCurrent(cookieEpoch, merchantSlug);

  if (offer) {
    if (!isCurrent()) return;
    const matches = snapshot.lines.filter(
      (line) => line.item.productId === offer.productId
    );
    const added = matches[0];
    const latest = context.stateRef.current.confirmed;
    // Only a single version advance from a cart without the item proves
    // ownership of the new line. A newer snapshot must never be overwritten.
    const ownAdd =
      sameCart(snapshot, before) &&
      snapshot.version === before.version + 1 &&
      !before.lines.some((line) => line.item.productId === offer.productId) &&
      matches.length === 1 &&
      added &&
      snapshot.lines.filter((line) => line.id === added.id).length === 1 &&
      !before.lines.some((line) => line.id === added.id);
    const superseded =
      latest &&
      (!sameCart(before, latest) ||
        (sameCart(before, snapshot) && latest.version > snapshot.version));
    if (!ownAdd || superseded || !confirmedSantaPrice(snapshot, added, offer)) {
      if (ownAdd && !superseded) {
        return cleanUpSantaAdd(context, generation, entry, {
          operationId: crypto.randomUUID(),
          cookieEpoch,
          line: added,
          receipt: snapshot,
        });
      }
      // An ambiguous receipt cannot identify the line we added. Use one
      // scoped read and preserve whatever lines the live cart contains.
      const current = superseded ? null : await readConfirmedCart(merchantSlug);
      if (isCurrent())
        rejectSantaAdd(context, generation, entry, before, current);
      return;
    }
  }

  dispatch({ generation, operationId, snapshot, type: 'command/reconciled' });
  finishImportOp(operationId, { ok: true, snapshot });
  void hydrateMissing(snapshot);
  offer?.onSettled?.('applied');
}
