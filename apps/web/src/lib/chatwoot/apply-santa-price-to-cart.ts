import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { CartPrincipal } from '@/lib/cart/principal';
import { getCart, mutateCart } from '@/lib/cart/service';
import { santaMinorUnits } from './santa-price-terms';

const MAX_OPERATION_ID_LENGTH = 128;
/** One retry: another edit of the cart may land between the read and the save. */
const PRICE_ATTEMPTS = 2;

export type SantaPriceOutcome =
  | 'applied'
  | 'already_priced'
  | 'not_applied'
  | 'not_permitted'
  | 'no_longer_holds';

/**
 * Saves Santa's price on the item just added, with the same
 * `set_negotiated_price` command the cart's bargain button sends, so the saved
 * cart's own limits apply.
 *
 * Only a single unit on one line is priced: a unit the shopper had saved
 * before is never repriced.
 */
export async function applySantaPriceToCart(
  input: PriceInput
): Promise<SantaPriceOutcome> {
  for (let attempt = 0; attempt < PRICE_ATTEMPTS; attempt += 1) {
    const outcome = await priceOnce(input, attempt);
    if (outcome !== 'conflict') return outcome;
  }
  return 'not_applied';
}

type PriceInput = {
  client: SupabaseClient;
  principal: CartPrincipal;
  offer: { productId: string; grantedPrice: number; currency: string };
  addOperationId: string;
};

async function priceOnce(
  input: PriceInput,
  attempt: number
): Promise<SantaPriceOutcome | 'conflict'> {
  const deps = { client: input.client, principal: input.principal };
  try {
    const current = await getCart(deps);
    if (!current.ok) return 'not_applied';
    // A number shown in one currency is never charged in another.
    if (current.cart.currency !== input.offer.currency) {
      return 'no_longer_holds';
    }
    const lines = current.cart.lines.filter(
      (candidate) => candidate.item.productId === input.offer.productId
    );
    const line = lines[0];
    if (lines.length !== 1 || !line || line.quantity !== 1) {
      return 'not_applied';
    }
    // The same rounding as the price the shopper was shown.
    const price = santaMinorUnits(input.offer.grantedPrice);
    // The effective price, bargained or not: only one at or below Santa's keeps.
    if (price >= line.unitPriceMinor) {
      return 'already_priced';
    }
    // The same right the cart's bargain button needs.
    if (!input.principal.allowedOperations.includes('set_negotiated_price')) {
      return 'not_permitted';
    }
    const result = await mutateCart(deps, {
      command: {
        type: 'set_negotiated_price',
        lineId: line.id,
        negotiatedUnitPriceMinor: price,
      },
      expectedVersion: current.cart.version,
      // A retry is a new command against a newer cart, so it gets its own id.
      operationId: `santa-${attempt}-${input.addOperationId}`.slice(
        0,
        MAX_OPERATION_ID_LENGTH
      ),
    });
    if (!result.ok && result.code === 'version_conflict') return 'conflict';
    // A lost reply is not a refusal: read what the cart actually holds.
    const after = result.ok ? result : await getCart(deps);
    // The cart can store a price as only proposed; that one is not charged.
    const saved = after.ok
      ? after.cart.lines.find((candidate) => candidate.id === line.id)
      : undefined;
    return saved?.negotiationStatus === 'accepted' &&
      saved.unitPriceMinor === price
      ? 'applied'
      : 'not_applied';
  } catch {
    console.error('[santa-cart-price] could not save the price');
    return 'not_applied';
  }
}
