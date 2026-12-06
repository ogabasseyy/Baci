import { requiresProductSelection } from '@baci/shared/lib';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import type { ChatAutoReplyProduct } from './chat-auto-reply';

export function projectChatProductCard(
  product: ChatProductResult,
  storeSlug: string,
  currency: string
): ChatAutoReplyProduct | null {
  const { slug, image_url, brand } = product;
  if (!slug || !/^[a-z0-9_]+(?:-[a-z0-9_]+)*$/i.test(slug)) return null;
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
    ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(storeSlug)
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
    ...(product.has_condition_offers ? { storefrontOnly: true } : {}),
    ...(Number.isFinite(product.price)
      ? { priceLabel: options ? `From ${price}` : price }
      : {}),
  };
}
