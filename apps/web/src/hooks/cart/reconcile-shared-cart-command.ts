import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { santaMinorUnits } from '@/lib/chatwoot/santa-price-terms';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import type { AddToCartOptions } from './cart-types';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import type { createCartProvisioning } from './shared-cart-provisioning';
import type { createCartSnapshotActions } from './shared-cart-snapshots';
import type { SharedCartPendingEntry } from './shared-cart-state';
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
  return (
    snapshot.currency === offer.currency &&
    line?.quantity === 1 &&
    line.lineTotalMinor === offeredMinor &&
    (offer.grantedPrice === offer.catalogPrice ||
      (line.negotiationStatus === 'accepted' &&
        line.negotiatedUnitPriceMinor === offeredMinor))
  );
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
  const offer =
    entry.intent.kind === 'add' ? entry.intent.options?.santaOffer : undefined;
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
      !before.lines.some((line) => line.id === added.id);
    const superseded =
      latest &&
      (!sameCart(before, latest) ||
        (sameCart(before, snapshot) && latest.version > snapshot.version));
    if (!ownAdd || superseded || !confirmedSantaPrice(snapshot, added, offer)) {
      let current: CartSnapshot | null = null;
      if (ownAdd && !superseded) {
        const removed = await sendSharedCartCommand(
          {
            operationId: crypto.randomUUID(),
            expectedVersion: snapshot.version,
            command: { type: 'remove', lineId: added.id },
          },
          merchantSlug
        );
        if (!isCurrent()) return;
        // A checkout or concurrent add/edit can win. Adopt the server's
        // current state, and never retry this compensating removal.
        const refreshed =
          removed.snapshot ?? (await readConfirmedCart(merchantSlug));
        current =
          refreshed &&
          sameCart(refreshed, snapshot) &&
          refreshed.version >= snapshot.version
            ? refreshed
            : snapshot;
      } else if (!superseded) {
        // An ambiguous receipt cannot identify the line we added. Use one
        // scoped read and preserve whatever lines the live cart contains.
        current = await readConfirmedCart(merchantSlug);
      }
      if (!isCurrent()) return;
      const confirmed = context.stateRef.current.confirmed;
      if (
        current &&
        sameCart(current, before) &&
        current.version >= before.version &&
        (!confirmed ||
          (sameCart(current, confirmed) &&
            current.version >= confirmed.version))
      ) {
        dispatch({ generation, snapshot: current, type: 'snapshot/polled' });
        void hydrateMissing(current);
      }
      dispatch({
        code: 'invalid_item',
        generation,
        operationId,
        retryable: false,
        type: 'command/failed',
      });
      offer.onSettled?.('rejected');
      return;
    }
  }

  dispatch({ generation, operationId, snapshot, type: 'command/reconciled' });
  finishImportOp(operationId, { ok: true, snapshot });
  void hydrateMissing(snapshot);
  offer?.onSettled?.('applied');
}
