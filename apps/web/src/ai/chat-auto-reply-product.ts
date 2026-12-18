import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';

export type ChatAutoReplyProduct = {
  name: string;
  slug: string;
  imageUrl?: string;
  productPath?: string;
  storeSlug?: string;
  brand?: string;
  priceLabel?: string;
  highlight?: string;
  currency?: string;
  initialProduct?: ChatwootProductCard;
  storefrontOnly?: boolean;
};
