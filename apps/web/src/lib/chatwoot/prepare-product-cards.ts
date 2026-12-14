import { PRODUCT_CARD_READ_BUDGET_MS } from '@/config/product-card-read-budget';
import 'server-only';

import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import { projectChatwootProductCardWithImages } from './product-card-colour-image';
import { resolveChatwootProductDestination } from './resolve-chatwoot-product-destination';

const MAX_SNAPSHOT_BYTES = 24_000;

/** Only the same public fields exposed by the existing product picker. */
export async function prepareChatwootProductCards(
  merchantId: string,
  cards: readonly ChatAutoReplyProduct[],
  verifiedStoreSlug?: string
): Promise<ChatAutoReplyProduct[]> {
  if (!verifiedStoreSlug) return [];
  const storeSlug = verifiedStoreSlug.toLowerCase();
  const renderableCards = cards.filter(
    (card) =>
      card.storeSlug?.toLowerCase() === storeSlug &&
      (!card.storefrontOnly || resolveChatwootProductDestination(card))
  );
  try {
    const client = createPublicClient({
      clientInfo: 'baci-chatwoot-product-card',
      signal: AbortSignal.timeout(PRODUCT_CARD_READ_BUDGET_MS),
    });

    const prepared = await Promise.all(
      renderableCards.map(async (card) => {
        if (card.storefrontOnly || !card.currency || card.initialProduct) {
          return card;
        }
        try {
          const snapshot = await readStorefrontPdpCoreSnapshot(client, {
            merchantId,
            productSlug: card.slug,
          });
          if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
            return card;
          const projected = await projectChatwootProductCardWithImages(client, {
            merchantId,
            currency: card.currency,
            product: snapshot.value.product,
            requestedSlug: card.slug,
          });
          if (!projected.ok) {
            if (projected.code !== 'unsupported_condition_offers') return card;
            return resolveChatwootProductDestination(card)?.publicOptionsUrl
              ? { ...card, storefrontOnly: true }
              : null;
          }

          const product = projected.product;
          return {
            ...card,
            ...(product.image ? { imageUrl: product.image } : {}),
            ...(Buffer.byteLength(JSON.stringify(product)) <= MAX_SNAPSHOT_BYTES
              ? { initialProduct: product }
              : {}),
          };
        } catch {
          return card;
        }
      })
    );
    return prepared.filter((card) => card !== null);
  } catch {
    return renderableCards;
  }
}
