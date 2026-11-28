import {
  isSantaGrantedPriceWithinCeiling,
  MAX_AUTO_NEGOTIATION_DISCOUNT_RATE,
} from '@baci/shared/lib';
import type { useCart } from '@/hooks/cart';
import type { ChatSantaCartOffer } from '@/schemas/chat-santa-cart-offer';

type CartState = Pick<
  ReturnType<typeof useCart>,
  'cart' | 'sharedCartRef' | 'applyNegotiatedPrice'
>;

/** About five seconds for the refreshed cart to reach the page. */
const ATTEMPTS = 20;
const WAIT_MS = 250;

/**
 * Gives a just-added item Santa's price through the cart's own bargain feature,
 * so the saved cart and checkout treat it like any bargained price.
 *
 * It acts only once the page shows the cart that contains the add, and only on
 * a single unit on one line: a unit saved earlier is never repriced.
 */
export async function applySantaCartPrice(input: {
  offer: ChatSantaCartOffer;
  getCartState: () => CartState;
  isCurrent: () => boolean;
  wait?: (ms: number) => Promise<void>;
}): Promise<'applied' | 'skipped'> {
  const { offer } = input;
  const wait =
    input.wait ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt <= ATTEMPTS; attempt += 1) {
    if (!input.isCurrent()) return 'skipped';
    const state = input.getCartState();
    if ((state.sharedCartRef?.version ?? -1) >= offer.cartVersion) {
      const lines = state.cart.filter((line) => line.id === offer.productId);
      const line = lines[0];
      if (
        lines.length !== 1 ||
        !line ||
        line.quantity !== 1 ||
        line.negotiatedPrice != null ||
        offer.grantedPrice >= line.price ||
        !isSantaGrantedPriceWithinCeiling(
          line.price,
          offer.grantedPrice,
          MAX_AUTO_NEGOTIATION_DISCOUNT_RATE * 100
        ) ||
        !state.applyNegotiatedPrice
      ) {
        return 'skipped';
      }
      state.applyNegotiatedPrice(line.cartItemId, offer.grantedPrice);
      return 'applied';
    }
    if (attempt < ATTEMPTS) await wait(WAIT_MS);
  }
  return 'skipped';
}
