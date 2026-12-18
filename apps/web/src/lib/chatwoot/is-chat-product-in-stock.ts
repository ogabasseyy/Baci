import 'server-only';

import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import { projectChatwootProductCard } from './product-card-projection';

const READ_BUDGET_MS = 3_000;

/**
 * Whether the chat's own product card would let a shopper add this product.
 * Throws when stock cannot be read: that is not the same as sold out.
 */
export async function isChatProductInStock(input: {
  merchantId: string;
  slug: string;
  currency: string;
}): Promise<boolean> {
  const client = createPublicClient({
    clientInfo: 'baci-santa-chat-stock',
    signal: AbortSignal.timeout(READ_BUDGET_MS),
  });
  const snapshot = await readStorefrontPdpCoreSnapshot(client, {
    merchantId: input.merchantId,
    productSlug: input.slug,
  });
  if (snapshot.status === 'unavailable') {
    throw new Error('Product stock is temporarily unavailable');
  }
  if (snapshot.status !== 'found' || snapshot.value.kind !== 'product') {
    return false;
  }
  const card = projectChatwootProductCard({
    merchantId: input.merchantId,
    currency: input.currency,
    product: snapshot.value.product,
    requestedSlug: input.slug,
  });
  return card.ok && card.product.availability === 'in_stock';
}
