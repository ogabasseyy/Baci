import { type CartSnapshot, findUnchangedCartLine } from '@baci/shared/cart';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { verifiedCartReceipt } from './cart-types';
import {
  cleanUpSantaAdd,
  type ReconcileContext,
  rejectSantaAdd,
  resumeSantaCartCleanup,
  sameCart,
  santaOfferOf,
} from './reconcile-santa-cleanup';
import { confirmedSantaPrice } from './santa-offer-add';
import {
  persistSantaCleanupState,
  settlePersistedWebSantaOffer,
} from './santa-recovery-storage';
import { fetchSharedCartSnapshot } from './shared-cart-client';
import type {
  SharedCartPendingEntry,
  SharedCartSantaCleanup,
} from './shared-cart-state';

export { resumeSantaCartCleanup };

async function readConfirmedCart(merchantSlug: string | null) {
  const fresh = await fetchSharedCartSnapshot(undefined, merchantSlug);
  return fresh.ok ? fresh.snapshot : null;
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
    // A direct add receipt can predate operation IDs, but must never contradict one.
    const ownAdd =
      sameCart(snapshot, before) &&
      snapshot.version === before.version + 1 &&
      !before.lines.some((line) => line.item.productId === offer.productId) &&
      matches.length === 1 &&
      added &&
      (added.santaOperationId === undefined ||
        added.santaOperationId === operationId) &&
      snapshot.lines.filter((line) => line.id === added.id).length === 1 &&
      !before.lines.some((line) => line.id === added.id);
    const priceOk = confirmedSantaPrice(snapshot, added, offer);
    const superseded =
      latest &&
      (!sameCart(before, latest) ||
        (sameCart(before, snapshot) && latest.version > snapshot.version));
    const keptInLatest =
      ownAdd &&
      priceOk &&
      Boolean(
        latest &&
          sameCart(latest, snapshot) &&
          latest.state === 'active' &&
          latest.version > snapshot.version &&
          findUnchangedCartLine(latest, snapshot, added)
      );
    if (!ownAdd || !priceOk || (superseded && !keptInLatest)) {
      if (ownAdd && !priceOk) {
        const cleanup: SharedCartSantaCleanup = {
          operationId: crypto.randomUUID(),
          cookieEpoch,
          line: added,
          receipt: snapshot,
        };
        persistSantaCleanupState(merchantSlug, cleanup, operationId);
        return cleanUpSantaAdd(context, generation, entry, cleanup);
      }
      const current = superseded ? null : await readConfirmedCart(merchantSlug);
      if (isCurrent())
        rejectSantaAdd(context, generation, entry, before, current);
      return;
    }
    if (added) {
      settlePersistedWebSantaOffer(
        merchantSlug,
        operationId,
        snapshot.cartId,
        added.id
      );
    }
  }

  dispatch({ generation, operationId, snapshot, type: 'command/reconciled' });
  finishImportOp(operationId, { ok: true, snapshot });
  void hydrateMissing(snapshot);
  offer?.onSettled?.('applied');
  const { intent } = entry;
  if (
    intent.kind !== 'add' ||
    !intent.options?.[verifiedCartReceipt] ||
    !isCurrent() ||
    !sameCart(before, snapshot)
  )
    return;
  const { variantId } = intent.options;
  const quantity = (cart: CartSnapshot) =>
    cart.lines.reduce(
      (sum, line) =>
        line.item.productId === intent.product.id &&
        line.item.variantId === variantId
          ? sum + line.quantity
          : sum,
      0
    );
  const latest = context.stateRef.current.confirmed;
  const expected = quantity(before) + intent.quantity;
  if (!variantId || quantity(snapshot) < expected) return;
  if (
    latest &&
    (!sameCart(latest, snapshot) ||
      (latest.version >= snapshot.version &&
        (latest.state !== 'active' || quantity(latest) < expected)))
  )
    return;
  intent.options[verifiedCartReceipt]();
}
