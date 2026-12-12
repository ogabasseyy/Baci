import {
  exactSantaMinorUnits,
  isSantaGrantedPriceWithinCeiling,
  withDeadline,
} from '@baci/shared/lib';
import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import { showCartToast } from '@/hooks/cart-notifications';
import { CONFIG } from '@/lib/config';
import { SHORT_TIMEOUT } from '@/lib/fetch-with-timeout';
import { createLogger } from '@/lib/logger';
import type { SantaProductLookupResult } from '@/schemas/santa-product-lookup';
import { santaProductLookupResponseSchema } from '@/schemas/santa-product-lookup';
import { useCartStore } from '@/stores/cart-store';
import type { CartItem } from '@/stores/cart-store.types';
import {
  forwardSharedCartWrite,
  hasSharedCartWriter,
  sharedCartWriterGeneration,
} from '@/stores/shared-cart-writer';
import {
  API_BASE_URL,
  SANTA_MERCHANT_SLUG_HEADER,
  STOREFRONT_MERCHANT_SLUG_HEADER,
} from './constants';

const log = createLogger('santa-cart');
const offersInFlight = new Set<string>();

async function fetchSantaProduct(
  offer: SantaWishOffer,
  expectedMerchantSlug: string,
  signal: AbortSignal
): Promise<SantaProductLookupResult | null> {
  const response = await fetch(`${API_BASE_URL}/api/chat/santa/product`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [STOREFRONT_MERCHANT_SLUG_HEADER]: expectedMerchantSlug,
    },
    body: JSON.stringify({
      name: offer.name,
      productId: offer.productId,
      santaOfferId: offer.santaOfferId,
      catalogPrice: offer.catalogPrice,
      grantedPrice: offer.grantedPrice,
    }),
    signal,
  });

  if (signal.aborted) return null;
  if (!response.ok) {
    throw new Error(`Santa product lookup failed (${response.status})`);
  }
  const resolvedMerchantSlug = response.headers
    .get(SANTA_MERCHANT_SLUG_HEADER)
    ?.trim();
  if (resolvedMerchantSlug !== expectedMerchantSlug) {
    log.warn('Santa product lookup storefront mismatch');
    return null;
  }

  const parsed = santaProductLookupResponseSchema.safeParse(
    await response.json()
  );
  if (!parsed.success)
    throw new Error('Santa product lookup returned an invalid payload');
  return parsed.data.currency === offer.currency ? parsed.data.product : null;
}

async function lookupSantaProduct(
  offer: SantaWishOffer,
  expectedMerchantSlug: string,
  callerSignal?: AbortSignal
): Promise<SantaProductLookupResult | null> {
  if (callerSignal?.aborted) return null;
  const deadlineMs = Date.now() + SHORT_TIMEOUT;
  const timeoutMessage = 'Santa product lookup timed out';
  const controller = new AbortController();
  let cancelLookup: () => void = () => undefined;
  const cancelled = new Promise<null>((resolve) => {
    cancelLookup = () => {
      resolve(null);
      controller.abort();
    };
  });
  callerSignal?.addEventListener('abort', cancelLookup, { once: true });

  try {
    // The chat renders independently. Bound both headers and JSON parsing
    // even when a transport does not settle its promise on abort.
    const product = await withDeadline(
      Promise.race([
        fetchSantaProduct(offer, expectedMerchantSlug, controller.signal),
        cancelled,
      ]),
      deadlineMs,
      timeoutMessage
    );
    if (Date.now() >= deadlineMs) throw new Error(timeoutMessage);
    return product;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    callerSignal?.removeEventListener('abort', cancelLookup);
  }
}

function isOfferCurrent(offer: SantaWishOffer) {
  return !!offer.santaOfferId && Date.parse(offer.expiresAt) > Date.now();
}

function matchesOffer(
  product: SantaProductLookupResult,
  offer: SantaWishOffer
) {
  return (
    !product.has_variants &&
    (product.minimum_order_quantity ?? 1) <= 1 &&
    product.id === offer.productId &&
    product.slug === offer.slug &&
    product.price === offer.catalogPrice &&
    (product.manage_stock === false || (product.stock ?? 0) > 0) &&
    exactSantaMinorUnits(offer.catalogPrice) !== null &&
    exactSantaMinorUnits(offer.grantedPrice) !== null &&
    offer.grantedPrice <= product.price &&
    isSantaGrantedPriceWithinCeiling(
      product.price,
      offer.grantedPrice,
      product.max_discount_percentage ?? 0
    )
  );
}

function buildSantaCartItem(
  product: SantaProductLookupResult,
  offer: SantaWishOffer
): Omit<CartItem, 'id'> {
  const hasDiscount = offer.grantedPrice < product.price;
  return {
    product_id: offer.productId,
    slug: offer.slug,
    name: product.name,
    price: product.price,
    quantity: 1,
    image_url: product.image ?? undefined,
    max_quantity: 1,
    isSantaOffer: true,
    santaOfferId: offer.santaOfferId,
    negotiatedPrice: hasDiscount ? offer.grantedPrice : undefined,
    negotiationStatus: hasDiscount ? 'accepted' : undefined,
  };
}

function offerNotApplied() {
  showCartToast('Santa’s offer failed. Check the price in your cart.', 'error');
  return false;
}

async function rollbackLocalOfferLine(
  inserted: CartItem,
  previousItems: readonly CartItem[],
  writerGeneration: number
): Promise<void> {
  const current = useCartStore.getState();
  const matching = current.items.filter((line) => line.id === inserted.id);
  // An ID alone cannot distinguish the insertion from a synchronous shopper
  // edit. Also keep the rollback out of a cart that was rebound during add.
  if (
    matching.length !== 1 ||
    matching[0] !== inserted ||
    previousItems.some((line) => line.id === inserted.id) ||
    current.cartWideNegotiationActive ||
    current.sharedCartRef ||
    hasSharedCartWriter() ||
    sharedCartWriterGeneration() !== writerGeneration
  ) {
    return;
  }
  await current.removeItem(inserted.id);
}

/** Cart actions are based only on verified offers received from this storefront. */
export async function fulfilSantaCartActions(args: {
  expectedMerchantSlug: string;
  resolvedMerchantSlug: string | undefined;
  signal?: AbortSignal;
  offers: SantaWishOffer[];
}): Promise<void> {
  if (args.resolvedMerchantSlug !== args.expectedMerchantSlug) return;
  for (const offer of args.offers) {
    await addSantaWishToCart(offer, args.signal, args.expectedMerchantSlug);
  }
}

export async function addSantaWishToCart(
  offer: SantaWishOffer,
  signal?: AbortSignal,
  expectedMerchantSlug = CONFIG.MERCHANT_SLUG.trim()
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (!isOfferCurrent(offer)) return offerNotApplied();

  const productKey = JSON.stringify([expectedMerchantSlug, offer.productId]);
  if (offersInFlight.has(productKey)) {
    showCartToast(
      'Another Santa offer for this item is already being added.',
      'info'
    );
    return false;
  }
  offersInFlight.add(productKey);

  try {
    const product = await lookupSantaProduct(
      offer,
      expectedMerchantSlug,
      signal
    );
    if (signal?.aborted) return false;
    if (!product || !isOfferCurrent(offer) || !matchesOffer(product, offer)) {
      return offerNotApplied();
    }

    const cart = useCartStore.getState();
    if (cart.items.some((item) => item.product_id === offer.productId)) {
      return offerNotApplied();
    }

    const item = buildSantaCartItem(product, offer);
    const forwarded = forwardSharedCartWrite({
      type: 'add',
      item,
      exclusiveOffer: { currency: offer.currency, expiresAt: offer.expiresAt },
    });
    let localWrite:
      | { inserted: CartItem | undefined; writerGeneration: number }
      | undefined;
    if (forwarded) {
      await forwarded;
    } else {
      // The local Naira cart also clears negotiated prices when an existing
      // cart-wide deal is invalidated. Leave that cart untouched.
      if (
        offer.currency !== 'NGN' ||
        cart.sharedCartRef ||
        cart.cartWideNegotiationActive
      ) {
        return offerNotApplied();
      }
      const writerGeneration = sharedCartWriterGeneration();
      localWrite = {
        inserted: cart.addItem(item, { returnLocalLine: true }),
        writerGeneration,
      };
    }

    const lines = useCartStore
      .getState()
      .items.filter((line) => line.product_id === offer.productId);
    const added = lines[0];
    if (
      lines.length !== 1 ||
      added?.quantity !== 1 ||
      added.voucher_token ||
      added.voucher_award_id ||
      (localWrite &&
        (added !== localWrite.inserted || added.price !== item.price)) ||
      (item.negotiatedPrice === undefined
        ? added.price !== offer.grantedPrice ||
          added.negotiatedPrice !== undefined ||
          added.negotiationStatus !== undefined
        : added.negotiationStatus !== 'accepted' ||
          added.negotiatedPrice !== offer.grantedPrice)
    ) {
      if (localWrite?.inserted?.product_id === offer.productId) {
        await rollbackLocalOfferLine(
          localWrite.inserted,
          cart.items,
          localWrite.writerGeneration
        );
      }
      return offerNotApplied();
    }
    showCartToast(`🎁 ${product.name} added to your cart`, 'success');
    return true;
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      return false;
    }
    log.error('Failed to add Santa wish to cart:', error);
    return offerNotApplied();
  } finally {
    offersInFlight.delete(productKey);
  }
}
