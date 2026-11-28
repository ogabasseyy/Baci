import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { CartPrincipal } from '@/lib/cart/principal';
import { getCart, mutateCart } from '@/lib/cart/service';

const MAX_OPERATION_ID_LENGTH = 128;

export type SantaPriceOutcome =
  | 'applied'
  | 'already_priced'
  | 'not_applied'
  | 'not_permitted';

/**
 * Saves Santa's price on the item just added, with the same
 * `set_negotiated_price` command the cart's bargain button sends, so the saved
 * cart's own limits apply.
 *
 * Only a single unit on one line is priced: a unit the shopper had saved
 * before is never repriced.
 */
export async function applySantaPriceToCart(input: {
  client: SupabaseClient;
  principal: CartPrincipal;
  offer: { productId: string; grantedPrice: number };
  addOperationId: string;
}): Promise<SantaPriceOutcome> {
  const deps = { client: input.client, principal: input.principal };
  try {
    const current = await getCart(deps);
    if (!current.ok) return 'not_applied';
    const lines = current.cart.lines.filter(
      (candidate) => candidate.item.productId === input.offer.productId
    );
    const line = lines[0];
    if (lines.length !== 1 || !line || line.quantity !== 1) {
      return 'not_applied';
    }
    // Up to whole minor units, so rounding never takes more than was granted
    // and never pushes an exact 2% offer past the cart's limit.
    const price = Math.ceil(input.offer.grantedPrice * 100 - 1e-6);
    if (line.negotiationStatus === 'accepted' || price >= line.unitPriceMinor) {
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
      operationId: `santa-${input.addOperationId}`.slice(
        0,
        MAX_OPERATION_ID_LENGTH
      ),
    });
    // The cart can store a price as only proposed; that one is not charged.
    const saved = result.ok
      ? result.cart.lines.find((candidate) => candidate.id === line.id)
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
