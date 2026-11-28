import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { CartPrincipal } from '@/lib/cart/principal';
import { getCart, mutateCart } from '@/lib/cart/service';

const MAX_OPERATION_ID_LENGTH = 128;

export type SantaPriceOutcome = 'applied' | 'already_priced' | 'not_applied';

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
    const price = Math.round(input.offer.grantedPrice * 100);
    if (line.negotiatedUnitPriceMinor != null || price >= line.unitPriceMinor) {
      return 'already_priced';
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
    return result.ok ? 'applied' : 'not_applied';
  } catch {
    console.error('[santa-cart-price] could not save the price');
    return 'not_applied';
  }
}
