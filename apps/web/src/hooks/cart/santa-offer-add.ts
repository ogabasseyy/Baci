import type { CartErrorCode, CartLine, CartSnapshot } from '@baci/shared/cart';
import {
  exactSantaMinorUnits,
  isSantaGrantedPriceWithinCeiling,
  santaMinorUnits,
} from '@baci/shared/lib';
import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import type { Product } from '@/lib/products';
import type { AddToCartOptions } from './cart-types';
import {
  createSentSantaRecovery,
  prepareSentSantaReplay,
} from './santa-sent-recovery';
import type { SharedCartFetchResult } from './shared-cart-client-types';
import { isTerminalCart } from './shared-cart-queue';
import type {
  SharedCartIntent,
  SharedCartPendingEntry,
  SharedCartSantaSent,
} from './shared-cart-state';

export { createSentSantaRecovery, prepareSentSantaReplay };

export function resolveSantaMerchantCurrency(
  merchant:
    | { slug?: string; payout_currency?: string | null }
    | null
    | undefined,
  cartSlug: string | null
): string | null {
  if (!cartSlug || merchant?.slug !== cartSlug) return null;
  return merchant.payout_currency?.trim().toUpperCase() || null;
}

/** Santa prices one fresh catalog unit. Existing lines keep their own prices. */
export function canAddSantaOffer(
  offer: SantaWishOffer,
  product: Pick<
    Product,
    | 'id'
    | 'slug'
    | 'price'
    | 'has_variants'
    | 'minimum_order_quantity'
    | 'manage_stock'
    | 'stock'
  > & { max_discount_percentage?: number },
  quantity: number,
  existingProduct: boolean,
  currency: string | null | undefined
): boolean {
  return (
    quantity === 1 &&
    !existingProduct &&
    !product.has_variants &&
    (product.minimum_order_quantity ?? 1) <= 1 &&
    offer.productId === product.id &&
    offer.slug === product.slug &&
    Boolean(currency) &&
    offer.currency === currency &&
    (product.manage_stock === false || (product.stock ?? 0) > 0) &&
    offer.catalogPrice === product.price &&
    offer.grantedPrice <= product.price &&
    exactSantaMinorUnits(offer.catalogPrice) !== null &&
    exactSantaMinorUnits(offer.grantedPrice) !== null &&
    isSantaGrantedPriceWithinCeiling(
      product.price,
      offer.grantedPrice,
      product.max_discount_percentage ?? 0
    ) &&
    Date.parse(offer.expiresAt) > Date.now()
  );
}

/** Recheck terms after a version conflict or delayed session bootstrap. */
export function canSendQueuedSantaAdd(
  intent: Extract<SharedCartIntent, { kind: 'add' }>,
  confirmed: CartSnapshot | null
): boolean {
  const offer = intent.options?.santaOffer;
  if (!offer) return true;

  const alreadyInCart =
    confirmed?.lines.some((line) => line.item.productId === offer.productId) ??
    false;
  return canAddSantaOffer(
    offer,
    intent.product,
    intent.quantity,
    alreadyInCart,
    confirmed?.currency
  );
}

type SantaOffer = NonNullable<AddToCartOptions['santaOffer']>;

export function confirmedSantaPrice(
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
    line?.isSantaOffer === true &&
    line.quantity === 1 &&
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

export function getSentSantaAdd(
  entry: SharedCartPendingEntry,
  confirmed: CartSnapshot
): SharedCartSantaSent | undefined {
  if (
    !entry.santaSent ||
    entry.intent.kind !== 'add' ||
    !entry.intent.options?.santaOffer
  )
    return undefined;
  return entry.santaSent.before.cartId === confirmed.cartId &&
    entry.santaSent.before.merchantId === confirmed.merchantId
    ? entry.santaSent
    : undefined;
}

export function retainSentSantaAdd(
  entry: SharedCartPendingEntry,
  before: CartSnapshot,
  envelope: SharedCartSantaSent['envelope'],
  retryable: boolean,
  hasExperience: boolean
): SharedCartSantaSent | undefined {
  if (
    !retryable ||
    hasExperience ||
    entry.intent.kind !== 'add' ||
    !entry.intent.options?.santaOffer
  )
    return undefined;
  return { before, envelope };
}

export type SentSantaReplayDecision =
  | { kind: 'replay' }
  | { kind: 'aborted' }
  | { kind: 'unconfirmed' }
  | { kind: 'drop'; snapshot?: CartSnapshot }
  | {
      kind: 'fail';
      code: CartErrorCode;
      retryable: boolean;
      sent?: SharedCartSantaSent;
    };

export async function verifySentSantaReplay(
  sent: SharedCartSantaSent,
  entry: SharedCartPendingEntry,
  confirmed: CartSnapshot,
  deps: {
    fetchSnapshot: () => Promise<SharedCartFetchResult>;
    isCurrent: () => boolean;
  }
): Promise<SentSantaReplayDecision> {
  if (confirmed.version > sent.before.version) return { kind: 'replay' };
  if (
    entry.intent.kind === 'add' &&
    canSendQueuedSantaAdd(entry.intent, confirmed)
  )
    return { kind: 'replay' };

  const live = await deps.fetchSnapshot();
  if (!deps.isCurrent()) return { kind: 'aborted' };
  if (!live.ok) {
    return {
      kind: 'fail',
      code: live.code,
      retryable: live.retryable,
      sent: live.retryable ? sent : undefined,
    };
  }
  if (isTerminalCart(live.snapshot))
    return { kind: 'drop', snapshot: live.snapshot };
  if (
    live.snapshot.cartId !== sent.before.cartId ||
    live.snapshot.merchantId !== sent.before.merchantId
  )
    return { kind: 'drop' };
  if (live.snapshot.version > sent.before.version) return { kind: 'replay' };
  // A pre-send version cannot prove the original transaction rolled back.
  return { kind: 'unconfirmed' };
}

export function rejectSantaOffer(
  entry: SharedCartPendingEntry,
  isCurrent: () => boolean
): void {
  if (entry.intent.kind === 'add' && isCurrent())
    entry.intent.options?.santaOffer?.onSettled?.('rejected');
}
