import type { CartErrorCode, CartSnapshot } from '@baci/shared/cart';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import {
  canSendQueuedSantaAdd,
  confirmedSantaPrice,
  getSentSantaAdd,
  rejectSantaOffer,
  retainSentSantaAdd,
  verifySentSantaReplay,
} from './santa-offer-add';
import { isSentFenceExpired } from './santa-recovery-ownership';
import {
  clearPersistedWebSantaRecovery,
  loadPersistedWebSantaRecoveries,
  savePersistedWebSantaSent,
} from './santa-recovery-storage';
import type { SharedCartFetchResult } from './shared-cart-client-types';
import type {
  SharedCartAction,
  SharedCartPendingEntry,
  SharedCartSantaSent,
} from './shared-cart-state';

export {
  canSendQueuedSantaAdd,
  confirmedSantaPrice,
  getSentSantaAdd,
  rejectSantaOffer,
  retainSentSantaAdd,
  verifySentSantaReplay,
};

type FailSantaCommand = (
  code: CartErrorCode,
  retryable: boolean,
  santaSent?: SharedCartSantaSent,
  recovery?: 'unconfirmed'
) => void;

export async function prepareSentSantaReplay(
  sent: SharedCartSantaSent,
  entry: SharedCartPendingEntry,
  confirmed: CartSnapshot,
  generation: number,
  isCurrent: () => boolean,
  dispatch: (action: SharedCartAction) => void,
  failCommand: FailSantaCommand,
  fetchSnapshot: () => Promise<SharedCartFetchResult>
): Promise<boolean> {
  const replay = await verifySentSantaReplay(sent, entry, confirmed, {
    fetchSnapshot,
    isCurrent,
  });
  if (replay.kind === 'aborted') return false;
  if (replay.kind === 'fail') {
    failCommand(replay.code, replay.retryable, replay.sent);
    return false;
  }
  if (replay.kind === 'unconfirmed') {
    // Stop the queue retry. A later snapshot can still reconcile the original add.
    failCommand('not_found', false, undefined, 'unconfirmed');
    return false;
  }
  if (replay.kind === 'drop') {
    if (replay.snapshot) {
      dispatch({
        generation,
        snapshot: replay.snapshot,
        type: 'snapshot/polled',
      });
    }
    failCommand('not_found', false);
    return false;
  }
  return true;
}

export function createSentSantaRecovery(args: {
  cookieEpoch: string | null | undefined;
  dispatch: (action: SharedCartAction) => void;
  entry: SharedCartPendingEntry;
  fetchSnapshot: () => Promise<SharedCartFetchResult>;
  generation: number;
  generationRef: { current: number };
  merchantSlug: string | null;
}) {
  const isCurrent = () =>
    args.generationRef.current === args.generation &&
    isCartCookieEpochCurrent(args.cookieEpoch, args.merchantSlug);
  const reject = (recovery?: 'unconfirmed') => {
    if (
      args.entry.intent.kind === 'add' &&
      args.entry.intent.options?.santaOffer
    ) {
      const inFlight =
        recovery === 'unconfirmed' &&
        loadPersistedWebSantaRecoveries(args.merchantSlug).some(
          (record) =>
            record.kind === 'sent' &&
            record.operationId === args.entry.operationId &&
            !isSentFenceExpired(record)
        );
      if (!inFlight)
        clearPersistedWebSantaRecovery(
          args.merchantSlug,
          args.entry.operationId
        );
    }
    rejectSantaOffer(args.entry, isCurrent);
  };
  return {
    beforeSend: (
      before: CartSnapshot,
      envelope: SharedCartSantaSent['envelope'],
      hasExperience: boolean
    ) => {
      if (
        hasExperience ||
        args.entry.intent.kind !== 'add' ||
        !args.entry.intent.options?.santaOffer
      ) {
        return;
      }
      const offer = args.entry.intent.options.santaOffer;
      savePersistedWebSantaSent(args.merchantSlug, {
        kind: 'sent',
        merchantId: before.merchantId,
        cartId: before.cartId,
        cookieEpoch: args.cookieEpoch,
        operationId: envelope.operationId,
        sentAt: Date.now(),
        before: {
          cartId: before.cartId,
          merchantId: before.merchantId,
          currency: before.currency,
          version: before.version,
          lineIds: before.lines.map((line) => line.id),
          hasProduct: before.lines.some(
            (line) => line.item.productId === offer.productId
          ),
        },
        offer: {
          productId: offer.productId,
          santaOfferId: offer.santaOfferId,
          slug: offer.slug,
          name: offer.name,
          currency: offer.currency,
          catalogPrice: offer.catalogPrice,
          grantedPrice: offer.grantedPrice,
          expiresAt: offer.expiresAt,
        },
      });
    },
    getSent: (confirmed: CartSnapshot) =>
      getSentSantaAdd(args.entry, confirmed),
    prepareReplay: (
      sent: SharedCartSantaSent,
      confirmed: CartSnapshot,
      fail: FailSantaCommand
    ) =>
      prepareSentSantaReplay(
        sent,
        args.entry,
        confirmed,
        args.generation,
        isCurrent,
        args.dispatch,
        fail,
        args.fetchSnapshot
      ),
    reject,
    retain: (
      before: CartSnapshot,
      envelope: SharedCartSantaSent['envelope'],
      retryable: boolean,
      hasExperience: boolean
    ) =>
      retainSentSantaAdd(
        args.entry,
        before,
        envelope,
        retryable,
        hasExperience
      ),
  };
}
