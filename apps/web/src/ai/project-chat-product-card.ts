import { requiresProductSelection } from '@baci/shared/lib';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { isStorefrontProductSlugSegment } from '@/lib/serialize-storefront-product-path-segment';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { isValidMerchantSlug } from '@/lib/validation';
import { chatwootProductSlugSchema } from '@/schemas/chatwoot-product-slug';
import type { ChatAutoReplyProduct } from './chat-auto-reply';

export function projectChatProductCard(
  product: ChatProductResult,
  storeSlug: string,
  currency: string
): ChatAutoReplyProduct | null {
  const { slug, image_url, brand } = product;
  if (!slug || !isStorefrontProductSlugSegment(slug)) return null;
  // Keep a working product-page link when the inline lookup cannot accept the slug.
  const inlineSlug = chatwootProductSlugSchema.safeParse(slug).success;
  const price = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(product.price);
  const options = requiresProductSelection(product);
  return {
    name: product.name,
    slug,
    currency,
    ...(image_url && URL.parse(image_url)?.protocol === 'https:'
      ? { imageUrl: image_url }
      : {}),
    ...(isValidMerchantSlug(storeSlug)
      ? {
          storeSlug,
          productPath: getStorefrontProductHref(
            {
              id: product.id,
              name: product.name,
              category: product.category,
              slug,
            },
            `/${storeSlug}`
          ),
        }
      : {}),
    ...(brand ? { brand } : {}),
    ...(product.has_condition_offers || !inlineSlug
      ? { storefrontOnly: true }
      : {}),
    ...(Number.isFinite(product.price)
      ? { priceLabel: options ? `From ${price}` : price }
      : {}),
  };
}
